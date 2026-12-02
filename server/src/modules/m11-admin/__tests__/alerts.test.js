// ALERT-01 (KAN-101): late or wrong-amount card payments and failed card refunds become admin alerts; a failed
// card refund can be sent again (same refund row); "Mark as handled" is recorded in the audit log.
const request = require('supertest');
const Stripe = require('stripe');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const env = require('../../../config/env');
const gateway = require('../../../adapters/paymentGateway');
const payments = require('../../m05-payment/service');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m11alerts');
const stripe = new Stripe('sk_test_signing_only');

function webhook(session) {
  const payload = JSON.stringify({ id: `evt_${Date.now()}`, object: 'event', type: 'checkout.session.completed', data: { object: session } });
  const header = stripe.webhooks.generateTestHeaderString({ payload, secret: env.STRIPE_WEBHOOK_SECRET });
  return request(app).post('/api/v1/payments/webhook').set('Content-Type', 'application/json').set('stripe-signature', header).send(payload).expect(200);
}

// Listeners run after the request answers: wait a moment for the alert.
async function eventually(read, done = Boolean) {
  let value;
  for (let i = 0; i < 40; i += 1) {
    value = await read();
    if (done(value)) return value;
    await new Promise((r) => setTimeout(r, 50));
  }
  return value;
}

let trip;
let rana;
let asAdmin;
let wrongAmountRef; // from the first test
const alertsFor = (reference) => prisma.adminAlert.findMany({ where: { reference }, orderBy: { id: 'asc' } });
const openList = async () => (await asAdmin.get('/api/v1/admin/alerts').expect(200)).body.alerts;

beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ name: 'Petra' });
  rana = await f.customer();
  asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR', { fullName: 'Layla Admin' }));
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  const refs = (await prisma.booking.findMany({ where: { customerId: rana.id }, select: { reference: true } })).map((b) => b.reference);
  await prisma.adminAlert.deleteMany({ where: { reference: { in: refs } } });
  await f.cleanup();
  await prisma.$disconnect();
});

describe('ALERT-01 admin alerts', () => {
  test('a signed webhook with the wrong amount creates one open alert and an automatic refund', async () => {
    jest.spyOn(gateway, 'refund').mockResolvedValue({ id: 're_wrong_1', status: 'succeeded' });
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, total: 650 });
    wrongAmountRef = b.reference;
    const session = { id: `cs_${b.reference}`, payment_status: 'paid', payment_intent: `pi_${b.reference}`, amount_total: 10000, currency: 'usd', metadata: { bookingReference: b.reference } };
    await webhook(session);
    await webhook(session); // Stripe retries: still one alert

    const alerts = await eventually(() => alertsFor(b.reference), (a) => a.length > 0);
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ kind: 'WRONG_AMOUNT', message: `Payment amount does not match booking ${b.reference}`, handledAt: null });
    expect(alerts[0].amount.toFixed(2)).toBe('100.00');
    const refunds = await prisma.payment.findMany({ where: { bookingId: b.id, type: 'REFUND' } });
    expect(refunds.map((r) => [r.refundStatus, r.amount.toFixed(2)])).toEqual([['COMPLETED', '100.00']]);
    expect((await openList()).map((a) => a.reference)).toContain(b.reference);
  });

  test('a failed card refund shows an alert; Retry with a working card completes it, the booking is REFUNDED and the alert closes', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CANCELLED', total: 650 });
    await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CARD', amount: 650, gatewayTxnId: `pi_${b.reference}`, paidOn: new Date() } });
    // Card 4000 0000 0000 5126: Stripe accepts the refund request, then it fails.
    jest.spyOn(gateway, 'refund').mockResolvedValue({ id: `re_fail_${b.reference}`, status: 'failed' });
    const refund = await payments.startRefund({ booking: b, amount: '650.00', reason: 'Cancelled by the customer', actor: null });
    expect(refund).toMatchObject({ refundStatus: 'PENDING', transactionId: null });

    await eventually(() => alertsFor(b.reference), (a) => a.length > 0);
    const shown = (await openList()).find((a) => a.reference === b.reference);
    expect(shown).toMatchObject({ kind: 'REFUND_FAILED', message: `Card refund failed for booking ${b.reference}`, canRetry: true, amount: '650.00' });

    gateway.refund.mockResolvedValue({ id: `re_ok_${b.reference}`, status: 'succeeded' });
    const res = await asAdmin.post(`/api/v1/payments/refunds/${refund.id}/retry`).expect(200);
    expect(res.body).toMatchObject({ refund: { id: refund.id, refundStatus: 'COMPLETED' }, message: 'The refund went through.' });
    expect(gateway.refund).toHaveBeenLastCalledWith(`pi_${b.reference}`, 65000);
    expect(await prisma.payment.count({ where: { bookingId: b.id, type: 'REFUND' } })).toBe(1); // never a second refund
    expect((await prisma.booking.findUnique({ where: { id: b.id } })).status).toBe('REFUNDED');

    const closed = await eventually(() => alertsFor(b.reference), (a) => a[0]?.handledAt);
    expect(closed[0].handledByName).toBe('System (refund completed)');
    await asAdmin.post(`/api/v1/payments/refunds/${refund.id}/retry`).expect(409); // already completed
  });

  test('a refund the provider is still processing cannot be retried; agents cannot retry', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CANCELLED' });
    await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CARD', amount: 650, gatewayTxnId: `pi_${b.reference}`, paidOn: new Date() } });
    jest.spyOn(gateway, 'refund').mockResolvedValue({ id: `re_pending_${b.reference}`, status: 'pending' });
    const refund = await payments.startRefund({ booking: b, amount: '650.00', reason: 'x', actor: null });
    const res = await asAdmin.post(`/api/v1/payments/refunds/${refund.id}/retry`).expect(409);
    expect(res.body.error).toMatch(/still processing/);
    const agent = await f.loggedIn(app, await f.staff('AGENT'));
    await agent.post(`/api/v1/payments/refunds/${refund.id}/retry`).expect(403);
    await agent.get('/api/v1/admin/alerts').expect(403);
  });

  test('"Mark as handled" removes the alert from the open list and the audit log shows who did it', async () => {
    const [alert] = await alertsFor(wrongAmountRef);
    const res = await asAdmin.post(`/api/v1/admin/alerts/${alert.id}/handled`).expect(200);
    expect(res.body.alert).toMatchObject({ handledBy: 'Layla Admin' });
    expect((await openList()).map((a) => a.id)).not.toContain(alert.id);
    const handled = (await asAdmin.get('/api/v1/admin/alerts?status=handled').expect(200)).body.alerts;
    expect(handled.map((a) => a.id)).toContain(alert.id);
    await asAdmin.post(`/api/v1/admin/alerts/${alert.id}/handled`).expect(409);
    const audit = await eventually(() => prisma.auditLogEntry.findFirst({ where: { action: 'alert.handled', entityId: alert.reference } }));
    expect(audit).toMatchObject({ actorName: 'Layla Admin' });
  });

  test('the dashboard badge counts open alerts, and failed emails for super admins only (the outbox is theirs)', async () => {
    const asSuper = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
    const before = (await asSuper.get('/api/v1/admin/alerts/summary').expect(200)).body;
    const email = await prisma.emailMessage.create({ data: { recipient: `x${f.domain}`, subject: 'Failed', bodyHtml: '<p>x</p>', status: 'FAILED' } });
    const after = (await asSuper.get('/api/v1/admin/alerts/summary').expect(200)).body;
    expect(after.failedEmails).toBe(before.failedEmails + 1);
    const branch = (await asAdmin.get('/api/v1/admin/alerts/summary').expect(200)).body;
    expect(branch.failedEmails).toBe(0);
    expect(branch.openAlerts).toBe((await openList()).length);
    await prisma.emailMessage.delete({ where: { id: email.id } });
  });
});
