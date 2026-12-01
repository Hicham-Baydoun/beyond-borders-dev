// ENH-06 (KAN-111): pay-by-link. An agent books by phone and sends the link; the customer pays without logging in
// through the same Checkout and signed webhook; expired, used, tampered or another booking's links are refused.
const request = require('supertest');
const Stripe = require('stripe');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const env = require('../../../config/env');
const mailer = require('../../../lib/mailer');
const gateway = require('../../../adapters/paymentGateway');
const { idle } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
// The first test waits (idle()) for the confirmation email and its two PDFs, which takes several seconds here.
jest.setTimeout(15000);
const f = fixtures('m05paylink');
// A fixed day before every 2027 departure of this file, so the tests do not depend on today's date.
const BASE = new Date('2027-03-01T09:00:00Z');
const stripe = new Stripe('sk_test_signing_only');

const traveler = (fullName) => ({
  fullName,
  dateOfBirth: '1988-04-02',
  passportNo: 'LR 1048372',
  passportExpiry: '2030-01-01',
});
const linkTo = async (email) => {
  await idle(); // M8 sends the link on payment.link_requested
  const mail = [...mailer.sent].reverse().find((m) => m.to === email && /\/pay\//.test(m.text ?? ''));
  return mail ? { mail, token: mail.text.match(/\/pay\/([A-Za-z0-9_-]+)/)[1] } : null;
};
function webhook(booking) {
  const session = {
    id: `cs_test_${booking.reference}`,
    payment_status: 'paid',
    payment_intent: `pi_${booking.reference}_${Math.random().toString(36).slice(2, 8)}`,
    amount_total: Math.round(Number(booking.totalPrice) * 100),
    currency: 'usd',
    metadata: { bookingReference: booking.reference },
  };
  const payload = JSON.stringify({
    id: `evt_${Date.now()}`,
    object: 'event',
    type: 'checkout.session.completed',
    data: { object: session },
  });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET });
  return request(app)
    .post('/api/v1/payments/webhook')
    .set('Content-Type', 'application/json')
    .set('stripe-signature', header)
    .send(payload);
}

let trip;
let rana;
let asAgent;
let asAdmin;
beforeAll(async () => {
  clock.setNow(BASE);
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 20 });
  rana = await f.customer({ fullName: 'Rana Khoury' });
  asAgent = await f.loggedIn(app, await f.staff('AGENT'));
  asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
});
afterEach(() => {
  clock.setNow(BASE);
  jest.restoreAllMocks();
});
afterAll(async () => {
  clock.reset();
  await f.cleanup();
  await prisma.$disconnect();
});

// A new customer for each booking unless sameCustomer: the outbox sends at most 3 one-time-link emails per address
// per hour, and this file sends more than that.
const phoneBooking = async ({ sameCustomer = false } = {}) => {
  if (!sameCustomer) rana = await f.customer({ fullName: 'Rana Khoury' });
  return (
    await asAgent
      .post('/api/v1/bookings')
      .send({
        customerId: rana.id,
        departureId: trip.departure.id,
        travelers: [traveler('Rana Khoury'), traveler('Sami Khoury')],
      })
      .expect(201)
  ).body.booking;
};
const sendLink = (reference) => asAgent.post('/api/v1/payments/links').send({ reference });
const visitor = () => request(app);

describe('ENH-06 pay-by-link', () => {
  test('TC-ENH-06-01: an agent books 2 travelers by phone and sends the link; the customer pays and the booking is confirmed with no agent action', async () => {
    const b = await phoneBooking();
    const sent = await sendLink(b.reference).expect(201);
    expect(sent.body.message).toBe(`The payment link was emailed to ${rana.email}. It works until the hold ends.`);
    const { mail, token } = await linkTo(rana.email);
    expect(mail.subject).toBe(`Pay for your Beyond Borders booking ${b.reference}`);

    // The customer opens the page without logging in: the booking, no passports.
    const page = (await visitor().get(`/api/v1/pay/${token}`).expect(200)).body.booking;
    expect(page).toMatchObject({
      reference: b.reference,
      status: 'PENDING',
      holdActive: true,
      totalPrice: '1300.00',
      travelers: ['Rana Khoury', 'Sami Khoury'],
    });
    expect(JSON.stringify(page)).not.toMatch(/LR1048372|passport/i);

    const create = jest
      .spyOn(gateway, 'createCheckout')
      .mockResolvedValue({ id: 'cs_test_link', url: 'https://checkout.stripe.com/c/pay/cs_test_link' });
    const go = await visitor().post(`/api/v1/pay/${token}/checkout`).expect(200);
    expect(go.body.url).toBe('https://checkout.stripe.com/c/pay/cs_test_link');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 130000,
        customerEmail: rana.email,
        successUrl: expect.stringContaining(`/pay/done?ref=${b.reference}`),
      }),
    );

    // Card 4242 4242 4242 4242 on Stripe's page; Stripe's signed webhook confirms it.
    await webhook(b).expect(200);
    const staffView = (await asAgent.get(`/api/v1/bookings/${b.reference}`).expect(200)).body.booking;
    expect(staffView.status).toBe('CONFIRMED');
    expect(staffView.paymentLink).toEqual({ sentAt: expect.any(String), openedAt: expect.any(String) });
    // Every step is in the audit log.
    const audit = await prisma.auditLogEntry.findMany({
      where: {
        entityId: b.reference,
        action: { in: ['payment.link_sent', 'payment.link_opened', 'booking.confirmed', 'booking.status_changed'] },
      },
    });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['payment.link_sent', 'payment.link_opened']));

    // The link is used up now.
    const used = await visitor().get(`/api/v1/pay/${token}`).expect(410);
    expect(used.body.error).toBe('This payment link has already been used. The booking is paid.');
  });

  test('TC-ENH-06-02: opening the link after the hold ended shows "This booking has expired" and starts no checkout', async () => {
    const b = await phoneBooking();
    await sendLink(b.reference).expect(201);
    const { token } = await linkTo(rana.email);
    clock.setNow(new Date(clock.now().getTime() + 25 * 3_600_000)); // the 24-hour hold has ended
    const create = jest.spyOn(gateway, 'createCheckout');
    expect((await visitor().get(`/api/v1/pay/${token}`).expect(410)).body.error).toBe(
      'This booking has expired. Call the agency to make a new booking.',
    );
    await visitor().post(`/api/v1/pay/${token}/checkout`).expect(410);
    expect(create).not.toHaveBeenCalled();
  });

  test('TC-ENH-06-03: a token cannot pay another booking, and a tampered or unknown token is refused', async () => {
    const first = await phoneBooking();
    const second = await phoneBooking({ sameCustomer: true });
    await sendLink(first.reference).expect(201);
    const { token } = await linkTo(rana.email);
    // The only booking a token reaches is its own.
    expect((await visitor().get(`/api/v1/pay/${token}`).expect(200)).body.booking.reference).toBe(first.reference);
    expect((await visitor().get(`/api/v1/pay/${token}`).expect(200)).body.booking.reference).not.toBe(second.reference);
    const tampered = `${token.slice(0, -2)}${token.endsWith('AA') ? 'BB' : 'AA'}`;
    expect((await visitor().get(`/api/v1/pay/${tampered}`).expect(404)).body.error).toBe(
      'This payment link is not valid. Check that you copied the whole link, or ask the agency to send a new one.',
    );
    await visitor().get('/api/v1/pay/not-a-real-token-at-all-123').expect(404);
    // A password-reset style token is not a payment link either.
    await visitor()
      .post(`/api/v1/pay/${'x'.repeat(43)}/checkout`)
      .expect(404);
  });

  test('the agent can extend a phone hold up to the agency maximum (a setting); the link follows the hold', async () => {
    const b = await phoneBooking();
    await asAdmin.patch('/api/v1/admin/settings').send({ paymentLinkHoldHours: 48 }).expect(200);
    await sendLink(b.reference).expect(201);
    const { token } = await linkTo(rana.email);
    const ext = await asAgent.post(`/api/v1/bookings/${b.reference}/extend-hold`).expect(200);
    expect(ext.body.message).toBe('The places are now held for 48 hours.');
    clock.setNow(new Date(clock.now().getTime() + 30 * 3_600_000)); // past the first 24 hours, inside 48
    expect((await visitor().get(`/api/v1/pay/${token}`).expect(200)).body.booking.holdActive).toBe(true);
    clock.setNow(BASE); // back, before the admin's session idles out (30 minutes)
    await asAdmin.patch('/api/v1/admin/settings').send({ paymentLinkHoldHours: 24 }).expect(200);
  });

  test('only staff send links, only for a booking waiting for payment', async () => {
    const asRana = await f.loggedIn(app, rana);
    await asRana.post('/api/v1/payments/links').send({ reference: 'ABCDEF' }).expect(403);
    const b = await phoneBooking();
    await prisma.booking.update({
      where: { reference: b.reference },
      data: { status: 'CONFIRMED', confirmedAt: clock.now() },
    });
    expect((await sendLink(b.reference).expect(409)).body.error).toBe(
      'Only a booking waiting for payment can get a payment link.',
    );
  });
});
