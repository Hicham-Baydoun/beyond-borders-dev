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
const NUMBERS = Array.from({ length: 19 }, (_, i) => `961705550${String(i + 1).padStart(2, '0')}`);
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
  expect(row).toMatchObject({ status: 'WAITING', lastError: 'WhatsApp did not accept the message.', customerId: booking.customerId });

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

test('a customer who turns WhatsApp off gets nothing more: no waiting message, no resend of a failed one', async () => {
  const { customer, booking } = await confirmedBooking({ phone: '+961 70 555 009', whatsappOptIn: true });
  jest.spyOn(whatsapp, 'send').mockResolvedValue(false); // WhatsApp refuses everything for now
  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });
  await notification.handlers[Events.DOCUMENT_ATTACHED]({ bookingId: booking.id, documentId: Date.now(), docType: 'E_TICKET' });
  const [gaveUp, waiting] = await prisma.emailMessage.findMany({ where: { channel: 'WHATSAPP', customerId: customer.id }, orderBy: { id: 'asc' } });
  await prisma.emailMessage.update({ where: { id: gaveUp.id }, data: { status: 'FAILED' } }); // its 24 hours of retries ran out
  expect(waiting.status).toBe('WAITING');

  const asCustomer = await f.loggedIn(app, customer);
  await asCustomer.put('/api/v1/profile/whatsapp').send({ optIn: false }).expect(200);
  for (const id of [gaveUp.id, waiting.id]) {
    expect(await prisma.emailMessage.findUnique({ where: { id } })).toMatchObject({ status: 'FAILED', lastError: 'Not sent: the customer turned WhatsApp updates off.' });
  }

  const asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  const refused = await asAdmin.post(`/api/v1/admin/emails/${gaveUp.id}/resend`).expect(409);
  expect(refused.body.error).toMatch(/stopped when the customer turned WhatsApp updates off/);
  jest.restoreAllMocks();
  clock.setNow(new Date(Date.now() + 11 * 60_000));
  await notification.sendDue();
  expect(sentTo('96170555009')).toHaveLength(0);

  // Opting in again later does not bring the stopped messages back.
  await asCustomer.put('/api/v1/profile/whatsapp').send({ optIn: true }).expect(200);
  await asAdmin.post(`/api/v1/admin/emails/${waiting.id}/resend`).expect(409);
  expect(sentTo('96170555009')).toHaveLength(0);
});

test('an opt-in saved just after staff changed the number is refused: the customer confirms the new number first', async () => {
  const customer = await f.customer({ phone: '+961 70 555 018' });
  const asCustomer = await f.loggedIn(app, customer);
  const accountsRepo = require('../../m01-accounts/repository');
  const findCustomerRecord = accountsRepo.findCustomerRecord;
  // The opt-in reads the old number; staff change it before the opt-in is written.
  jest.spyOn(accountsRepo, 'findCustomerRecord').mockImplementationOnce(async (id) => {
    const seen = await findCustomerRecord(id);
    await prisma.customer.update({ where: { id }, data: { phone: '+961 70 555 019' } });
    return seen;
  });
  const res = await asCustomer.put('/api/v1/profile/whatsapp').send({ optIn: true }).expect(409);
  expect(res.body.error).toMatch(/phone number on your account just changed/);
  expect((await prisma.customer.findUnique({ where: { id: customer.id } })).whatsappOptIn).toBe(false);
});

test('consent is read again just before sending: an opt-out the queue did not see still counts', async () => {
  const { customer, booking } = await confirmedBooking({ phone: '+961 70 555 011', whatsappOptIn: true });
  jest.spyOn(whatsapp, 'send').mockResolvedValueOnce(false);
  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });
  // The opt-out lands while the message waits, but outside the profile page (as when it races a handler).
  await prisma.customer.update({ where: { id: customer.id }, data: { whatsappOptIn: false } });

  clock.setNow(new Date(Date.now() + 11 * 60_000));
  await notification.sendDue();
  const row = await prisma.emailMessage.findFirst({ where: { channel: 'WHATSAPP', customerId: customer.id } });
  expect(row).toMatchObject({ status: 'FAILED', lastError: 'Not sent: the customer turned WhatsApp updates off.' });
  expect(sentTo('96170555011')).toHaveLength(0);
});

test('a new phone number needs a new opt-in: staff changing it turns WhatsApp off for that customer', async () => {
  const customer = await f.customer({ phone: '+961 70 555 012', whatsappOptIn: true });
  const asAgent = await f.loggedIn(app, await f.staff('AGENT'));
  await asAgent.patch(`/api/v1/customers/${customer.id}`).send({ phone: '+961 70 555 013' }).expect(200);
  expect((await prisma.customer.findUnique({ where: { id: customer.id } })).whatsappOptIn).toBe(false);

  // The same number written another way is not a new number.
  await prisma.customer.update({ where: { id: customer.id }, data: { whatsappOptIn: true } });
  for (const phone of ['+96170555013', '00961 70 555 013']) {
    await asAgent.patch(`/api/v1/customers/${customer.id}`).send({ phone }).expect(200);
    expect((await prisma.customer.findUnique({ where: { id: customer.id } })).whatsappOptIn).toBe(true);
  }
});

test('a message is never redirected: after a new number, an old message fails and cannot be resent', async () => {
  const { customer, booking } = await confirmedBooking({ phone: '+961 70 555 015', whatsappOptIn: true });
  jest.spyOn(whatsapp, 'send').mockResolvedValueOnce(false);
  await notification.handlers[Events.BOOKING_CONFIRMED]({ bookingId: booking.id });
  // While it waits for its retry, the number changes and the customer opts in again for the new one.
  await prisma.customer.update({ where: { id: customer.id }, data: { phone: '+961 70 555 016', whatsappOptIn: true } });

  clock.setNow(new Date(Date.now() + 11 * 60_000));
  await notification.sendDue();
  const row = await prisma.emailMessage.findFirst({ where: { channel: 'WHATSAPP', customerId: customer.id } });
  expect(row).toMatchObject({ status: 'FAILED', recipient: '96170555015', lastError: "Not sent: the customer's phone number changed after this message was queued." });
  const asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  const refused = await asAdmin.post(`/api/v1/admin/emails/${row.id}/resend`).expect(409);
  expect(refused.body.error).toMatch(/phone number changed/);
  expect(sentTo('96170555016')).toHaveLength(0);
});

test('turning WhatsApp off leaves the messages already sent as Sent', async () => {
  const customer = await f.customer({ phone: '+961 70 555 017', whatsappOptIn: true });
  const link = { customer, reference: 'KEEPIT', amount: '10.00', until: 'Fri 11 Jun, 10:00', link: 'https://bbtravel.example/pay/keep' };
  const sent = await notification.whatsappPaymentLink({ ...link, expiresAt: new Date(Date.now() + 3_600_000) });
  expect(sent.status).toBe('SENT');
  expect(await notification.stopWhatsApp(customer.id)).toBe(0);
  expect(await prisma.emailMessage.findUnique({ where: { id: sent.id } })).toMatchObject({ status: 'SENT', lastError: null });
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
    .send({ fullName: 'Sara Haddad', email, phone: '+961 70 555 006', password: 'Travel2027', whatsappOptIn: true, branchId: (await f.branch()).id })
    .expect(201);
  expect((await prisma.customer.findUnique({ where: { email } })).whatsappOptIn).toBe(true);

  const asCustomer = await f.loggedIn(app, await f.customer({ phone: '+961 70 555 007' }));
  expect((await asCustomer.get('/api/v1/profile/whatsapp').expect(200)).body).toEqual({ available: true, optIn: false });
  expect((await asCustomer.put('/api/v1/profile/whatsapp').send({ optIn: true }).expect(200)).body).toEqual({ available: true, optIn: true });

  // One WhatsApp message and one email made here: the WhatsApp filter keeps the first and leaves out the second.
  const opted = await f.customer({ phone: '+961 70 555 014', whatsappOptIn: true });
  const link = { customer: opted, reference: 'FILTER', amount: '10.00', until: 'Fri 11 Jun, 10:00', link: 'https://bbtravel.example/pay/filter' };
  const message = await notification.whatsappPaymentLink({ ...link, expiresAt: new Date(Date.now() + 3_600_000) });
  const mail = await notification.queue({ to: opted.email, subject: 'Outbox filter check', html: '<p>Outbox filter check</p>' });
  const asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  const listed = (await asAdmin.get('/api/v1/admin/emails?status=SENT&channel=WHATSAPP').expect(200)).body.emails;
  expect(listed.map((e) => e.id)).toContain(message.id);
  expect(listed.map((e) => e.id)).not.toContain(mail.id);
  expect(listed.every((e) => e.channel === 'WHATSAPP' && e.status === 'SENT')).toBe(true);
});
