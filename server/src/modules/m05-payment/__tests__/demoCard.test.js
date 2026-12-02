// The card form on our own page (CARD_PAYMENTS=demo): the card is checked, the payment is recorded like a gateway
// payment and the booking is confirmed; no money moves and the card number is never stored.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const env = require('../../../config/env');
const accounts = require('../../m01-accounts/service');
const { Events, on, idle } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m05democard');

const events = [];
for (const name of [Events.PAYMENT_RECEIVED, Events.BOOKING_CONFIRMED]) on(name, (p) => events.push({ name, ...p }));

const VISA = { cardholder: 'Rana Khoury', cardNumber: '4242 4242 4242 4242', expiry: '08/30', cvc: '123' };
const withBooking = async (over = {}) => f.booking({ departure: trip.departure, customerId: rana.id, travelers: 2, total: 1300, ...over });
const bookingRow = (id) => prisma.booking.findUnique({ where: { id }, include: { payments: true } });

let trip;
let rana;
let asRana;
beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 30 });
  rana = await f.customer({ fullName: 'Rana Khoury' });
  asRana = await f.loggedIn(app, rana);
});
afterEach(() => {
  env.CARD_PAYMENTS = 'demo';
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('demo card payments', () => {
  test('the pay sections are told to show the card form', async () => {
    expect((await request(app).get('/api/v1/payments/options').expect(200)).body).toEqual({ card: 'demo' });
  });

  test('a valid card pays the full total: one CARD payment, the booking confirmed, only the last 4 digits kept', async () => {
    const b = await withBooking();
    const res = await asRana.post('/api/v1/payments/card').send({ reference: b.reference, ...VISA }).expect(201);
    expect(res.body).toMatchObject({ status: 'CONFIRMED', payment: { method: 'CARD', amount: '1300.00', card: { brand: 'Visa', last4: '4242' } } });
    expect(res.body.payment.transactionId).toMatch(/^demo_pi_/);

    const row = await bookingRow(b.id);
    expect(row.status).toBe('CONFIRMED');
    expect(row.payments).toHaveLength(1);
    expect(row.payments[0]).toMatchObject({ type: 'PAYMENT', method: 'CARD', cardBrand: 'Visa', cardLast4: '4242', receiptNo: null });
    await idle();
    expect(events.filter((e) => e.name === Events.PAYMENT_RECEIVED && e.bookingId === b.id)).toEqual([expect.objectContaining({ method: 'CARD', actor: expect.objectContaining({ kind: 'CUSTOMER', id: rana.id }) })]);
    // The number is in no table: not on the payment, not in the audit log.
    const audit = await prisma.auditLogEntry.findMany({ where: { entityId: b.reference }, select: { action: true, details: true } });
    expect(audit.map((a) => a.action)).toContain('payment.received');
    expect(JSON.stringify([row.payments, audit])).not.toMatch(/4242424242424242|4242 4242/);

    // Paying again is refused: the booking is already paid.
    expect((await asRana.post('/api/v1/payments/card').send({ reference: b.reference, ...VISA }).expect(409)).body.error).toMatch(/already paid/);
  });

  test('a declined test card changes nothing', async () => {
    const b = await withBooking();
    const res = await asRana.post('/api/v1/payments/card').send({ reference: b.reference, ...VISA, cardNumber: '4000 0000 0000 0002' }).expect(402);
    expect(res.body).toMatchObject({ error: expect.stringMatching(/declined/), details: { code: 'CARD_DECLINED' } });
    const row = await bookingRow(b.id);
    expect(row.status).toBe('PENDING');
    expect(row.payments).toHaveLength(0);
  });

  test('a mistyped number, an expired card and a short American Express code are refused under their fields', async () => {
    const b = await withBooking();
    const pay = (card) => asRana.post('/api/v1/payments/card').send({ reference: b.reference, ...VISA, ...card }).expect(400);
    expect((await pay({ cardNumber: '4242 4242 4242 4241' })).body.details.cardNumber[0]).toMatch(/not valid/);
    expect((await pay({ expiry: '01/20' })).body.details.expiry[0]).toMatch(/expired/);
    expect((await pay({ expiry: '13/30' })).body.details.expiry[0]).toMatch(/MM\/YY/);
    expect((await pay({ cardNumber: '3782 822463 10005', cvc: '123' })).body.details.cvc[0]).toMatch(/4 digits/);
    expect((await bookingRow(b.id)).status).toBe('PENDING');
  });

  test("only the owner pays, only while the hold runs, and staff can't use the customer route", async () => {
    const someoneElse = await f.loggedIn(app, await f.customer());
    const mine = await withBooking();
    await someoneElse.post('/api/v1/payments/card').send({ reference: mine.reference, ...VISA }).expect(404);
    const late = await withBooking({ holdUntil: new Date(Date.now() - 1000) });
    expect((await asRana.post('/api/v1/payments/card').send({ reference: late.reference, ...VISA }).expect(409)).body.details.code).toBe('HOLD_ENDED');
    const asAgent = await f.loggedIn(app, await f.staff('AGENT'));
    await asAgent.post('/api/v1/payments/card').send({ reference: mine.reference, ...VISA }).expect(403);
    expect((await bookingRow(late.id)).payments).toHaveLength(0);
  });

  test('with CARD_PAYMENTS=stripe the card form is switched off', async () => {
    env.CARD_PAYMENTS = 'stripe';
    const b = await withBooking();
    expect((await asRana.post('/api/v1/payments/card').send({ reference: b.reference, ...VISA }).expect(409)).body.details.code).toBe('NOT_DEMO');
    expect((await request(app).get('/api/v1/payments/options')).body.card).toBe('stripe');
  });

  test('cancelling a booking paid by demo card refunds it at once, back to the card (BR-05)', async () => {
    const b = await withBooking();
    await asRana.post('/api/v1/payments/card').send({ reference: b.reference, ...VISA }).expect(201);
    const res = await asRana.post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Change of plans' }).expect(200);
    expect(res.body.refund).toMatchObject({ type: 'REFUND', method: 'CARD', refundStatus: 'COMPLETED', card: { brand: 'Visa', last4: '4242' } });
    expect(res.body.refund.transactionId).toMatch(/^demo_re_/);
    expect((await bookingRow(b.id)).status).toBe('REFUNDED');
  });

  test('a payment link can be paid with the card form, without logging in', async () => {
    const b = await withBooking();
    const token = await accounts.issuePaymentLinkToken(b.id, b.holdUntil);
    const res = await request(app).post(`/api/v1/pay/${token}/card`).send(VISA).expect(201);
    expect(res.body).toMatchObject({ status: 'CONFIRMED', reference: b.reference });
    expect((await bookingRow(b.id)).status).toBe('CONFIRMED');
    await idle();
    // Paid: the link is used up.
    expect((await request(app).get(`/api/v1/pay/${token}`)).status).toBe(410);
  });
});
