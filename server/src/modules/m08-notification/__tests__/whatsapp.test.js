// ENH-12 (KAN-117): WhatsApp copies of the customer messages, through the outbox, for customers who opted in.
const request = require('supertest');
const env = require('../../../config/env');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const mailer = require('../../../lib/mailer');
const whatsapp = require('../../../adapters/whatsapp');
const { Events } = require('../../../lib/eventBus');
const { createApp } = require('../../../app');
const { fixtures } = require('../../../../tests/fixtures');
const notification = require('../service');

const app = createApp();
const f = fixtures('m08wa');
const KEYS = ['WHATSAPP_ENABLED', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID'];
const saved = {};
const NUMBERS = Array.from({ length: 10 }, (_, i) => `961705550${String(i + 1).padStart(2, '0')}`);
const sentTo = (number) => whatsapp.sent.filter((m) => m.to === number);

let trip;
beforeAll(async () => {
  for (const k of KEYS) saved[k] = env[k];
  // The token is made at run time: a fixed one looks like a leaked key to the secret scanner. Nothing is sent in tests.
  Object.assign(env, { WHATSAPP_ENABLED: true, WHATSAPP_TOKEN: require('crypto').randomBytes(16).toString('hex'), WHATSAPP_PHONE_NUMBER_ID: '1234567890' });
  await f.cleanup();
  trip = await f.trip({ price: 890, departures: [['2027-06-12', '2027-06-16']] });
});
afterEach(() => {
  clock.reset();
  jest.restoreAllMocks();
});
afterAll(async () => {
  Object.assign(env, saved);
  await prisma.emailMessage.deleteMany({ where: { OR: [{ recipient: { in: NUMBERS } }, { recipient: { endsWith: f.domain } }] } });
  await f.cleanup();
  await prisma.$disconnect();
});

async function confirmedBooking(customerOver) {
  const customer = await f.customer(customerOver);
  const booking = await f.booking({ departure: trip.departure, customerId: customer.id, status: 'CONFIRMED' });
  return { customer, booking };
}

test('a confirmed booking for a customer who opted in queues one email and one WhatsApp message, once', async () => {
  const { customer, booking } = await confirmedBooking({ fullName: 'Rana Khoury', phone: '+961 70 555 001', whatsappOptIn: true });
  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });
  expect(mailer.sent.filter((m) => m.to === customer.email)).toHaveLength(1);
  const [message] = sentTo('96170555001');
  expect(message.template).toBe('booking_confirmed');
  expect(message.params).toEqual(['Rana Khoury', booking.reference, expect.stringContaining('Istanbul'), expect.stringContaining(`/bookings/${booking.reference}`)]);

  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id }); // a replayed event
  expect(sentTo('96170555001')).toHaveLength(1);
  expect(mailer.sent.filter((m) => m.to === customer.email)).toHaveLength(1);
});

test('customers who did not opt in get no WhatsApp message', async () => {
  const { booking } = await confirmedBooking({ phone: '+961 70 555 002' });
  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });
  expect(sentTo('96170555002')).toHaveLength(0);
});

test('with WhatsApp switched off, nobody gets one, even after opting in', async () => {
  env.WHATSAPP_ENABLED = false;
  try {
    const { booking } = await confirmedBooking({ phone: '+961 70 555 003', whatsappOptIn: true });
    await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });
    expect(sentTo('96170555003')).toHaveLength(0);
  } finally {
    env.WHATSAPP_ENABLED = true;
  }
});

test('a failure at WhatsApp is retried like an email', async () => {
  const { booking } = await confirmedBooking({ phone: '+961 70 555 004', whatsappOptIn: true });
  jest.spyOn(whatsapp, 'send').mockResolvedValueOnce(false);
  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });
  const row = await prisma.emailMessage.findFirst({ where: { channel: 'WHATSAPP', recipient: '96170555004' } });
  expect(row).toMatchObject({ status: 'WAITING', lastError: 'WhatsApp did not accept the message.' });

  clock.setNow(new Date(Date.now() + 11 * 60_000)); // the retry job, 10 minutes later
  await notification.sendDue();
  expect(await prisma.emailMessage.findUnique({ where: { id: row.id } })).toMatchObject({ status: 'SENT' });
});

test('switched off on the site, a message still waiting is not sent', async () => {
  const { booking } = await confirmedBooking({ phone: '+961 70 555 008', whatsappOptIn: true });
  jest.spyOn(whatsapp, 'send').mockResolvedValueOnce(false);
  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });
  const row = await prisma.emailMessage.findFirst({ where: { channel: 'WHATSAPP', recipient: '96170555008' } });
  expect(row.status).toBe('WAITING');

  env.WHATSAPP_ENABLED = false;
  try {
    clock.setNow(new Date(Date.now() + 11 * 60_000));
    await notification.sendDue();
  } finally {
    env.WHATSAPP_ENABLED = true;
  }
  expect(await prisma.emailMessage.findUnique({ where: { id: row.id } })).toMatchObject({ status: 'FAILED', lastError: 'Not sent: WhatsApp was switched off on the site.' });
  expect(sentTo('96170555008')).toHaveLength(0);
});

test('a customer who turns WhatsApp off gets nothing more, not even a message waiting for a retry', async () => {
  const { customer, booking } = await confirmedBooking({ phone: '+961 70 555 009', whatsappOptIn: true });
  jest.spyOn(whatsapp, 'send').mockResolvedValueOnce(false);
  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });

  const asCustomer = await f.loggedIn(app, customer);
  await asCustomer.put('/api/v1/profile/whatsapp').send({ optIn: false }).expect(200);
  const row = await prisma.emailMessage.findFirst({ where: { channel: 'WHATSAPP', recipient: '96170555009' } });
  expect(row).toMatchObject({ status: 'FAILED', lastError: 'Not sent: the customer turned WhatsApp updates off.' });

  const asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
  const refused = await asAdmin.post(`/api/v1/admin/emails/${row.id}/resend`).expect(409);
  expect(refused.body.error).toMatch(/turned WhatsApp updates off/);
  clock.setNow(new Date(Date.now() + 11 * 60_000));
  await notification.sendDue();
  expect(sentTo('96170555009')).toHaveLength(0);
});

test('a WhatsApp problem never stops the departure reminders of the other customers', async () => {
  const leaving = { departure: trip.departure, status: 'CONFIRMED' };
  const first = await f.customer({ phone: '+961 70 555 010', whatsappOptIn: true });
  const second = await f.customer();
  await f.booking({ ...leaving, customerId: first.id });
  await f.booking({ ...leaving, customerId: second.id });
  clock.setNow(new Date('2027-06-09T06:00:00Z')); // 3 days before the departure, in Beirut
  const create = prisma.emailMessage.create.bind(prisma.emailMessage);
  const logged = jest.spyOn(console, 'error').mockImplementation(() => {});
  jest.spyOn(prisma.emailMessage, 'create').mockImplementation((args) =>
    args.data.channel === 'WHATSAPP' ? Promise.reject(Object.assign(new Error('connection lost'), { code: 'P1001' })) : create(args));
  await notification.sendDepartureReminders();
  expect(logged).toHaveBeenCalledWith('WhatsApp message could not be queued', { template: 'departure_reminder', code: 'P1001' });
  expect(mailer.sent.filter((m) => m.to === first.email)).toHaveLength(1);
  expect(mailer.sent.filter((m) => m.to === second.email)).toHaveLength(1);
});

test('the payment link goes on WhatsApp too; the link is wiped from the outbox once sent', async () => {
  const customer = await f.customer({ phone: '+961 70 555 005', whatsappOptIn: true });
  const row = await notification.whatsappPaymentLink({
    customer,
    reference: 'PAYLNK',
    amount: '890.00',
    until: 'Fri 11 Jun, 10:00',
    link: 'https://bbtravel.example/pay/one-time-token',
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  expect(row).toMatchObject({ status: 'SENT', bodyText: null });
  expect(sentTo('96170555005')[0].params).toContain('https://bbtravel.example/pay/one-time-token');
});

test('customers choose WhatsApp at sign-up and on their profile; the outbox can show WhatsApp only', async () => {
  expect((await request(app).get('/api/v1/channels').expect(200)).body).toEqual({ whatsapp: true });

  const email = `sara${Date.now()}${f.domain}`;
  await request(app)
    .post('/api/v1/auth/register')
    .send({ fullName: 'Sara Haddad', email, phone: '+961 70 555 006', password: 'Travel2027', whatsappOptIn: true })
    .expect(201);
  expect((await prisma.customer.findUnique({ where: { email } })).whatsappOptIn).toBe(true);

  const asCustomer = await f.loggedIn(app, await f.customer({ phone: '+961 70 555 007' }));
  expect((await asCustomer.get('/api/v1/profile/whatsapp').expect(200)).body).toEqual({ available: true, optIn: false });
  expect((await asCustomer.put('/api/v1/profile/whatsapp').send({ optIn: true }).expect(200)).body).toEqual({ available: true, optIn: true });

  const asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
  const listed = (await asAdmin.get('/api/v1/admin/emails?status=SENT&channel=WHATSAPP').expect(200)).body.emails;
  expect(listed.length).toBeGreaterThan(0);
  expect(listed.every((e) => e.channel === 'WHATSAPP')).toBe(true);
});
