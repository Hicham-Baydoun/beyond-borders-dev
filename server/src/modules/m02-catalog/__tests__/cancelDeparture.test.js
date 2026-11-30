// FR-CAT-05: the administrator cancels a departure; every booking on it is cancelled with a full refund and the
// customers are emailed. FR-SRC-02 sorting is in m03-search's tests.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const mailer = require('../../../lib/mailer');
const gateway = require('../../../adapters/paymentGateway');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m02cxl');

async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
}
const statusOf = async (id) => (await prisma.booking.findUnique({ where: { id } })).status;

let admin;
let asAdmin;
beforeAll(async () => {
  await f.cleanup();
  admin = await f.staff('SUPER_ADMIN', { fullName: 'Catalog Admin' });
});
beforeEach(async () => {
  clock.setNow('2027-03-01T09:00:00Z');
  asAdmin = await f.loggedIn(app, admin);
});
afterEach(() => {
  clock.reset();
  jest.restoreAllMocks();
});
afterAll(async () => {
  await new Promise((r) => setTimeout(r, 400));
  await prisma.emailMessage.deleteMany({ where: { recipient: { endsWith: f.domain } } });
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-CAT-05 cancel a departure', () => {
  test('TC-CAT-05-01: card booking refunded in full, cash refund pending, unpaid booking no refund; all emailed; hidden from search', async () => {
    const t = await f.trip({ name: 'Paris', country: 'France', price: 1450, departures: [['2027-09-10', '2027-09-15']] });
    const [a, b, c] = [await f.customer({ fullName: 'Card Customer' }), await f.customer({ fullName: 'Cash Customer' }), await f.customer({ fullName: 'Unpaid Customer' })];
    const card = await f.booking({ departure: t.departure, customerId: a.id, status: 'CONFIRMED', travelers: 2, total: 2900, holdUntil: new Date('2027-01-01T00:00:00Z') });
    await prisma.payment.create({ data: { bookingId: card.id, type: 'PAYMENT', method: 'CARD', amount: 2900, gatewayTxnId: `pi_${card.reference}` } });
    const cash = await f.booking({ departure: t.departure, customerId: b.id, status: 'CONFIRMED', total: 1450, holdUntil: new Date('2027-01-01T00:00:00Z') });
    await prisma.payment.create({ data: { bookingId: cash.id, type: 'PAYMENT', method: 'CASH', amount: 1450, receiptNo: 'R-PARIS' } });
    const unpaid = await f.booking({ departure: t.departure, customerId: c.id, total: 1450, holdUntil: new Date('2027-03-02T09:00:00Z') });
    const refund = jest.spyOn(gateway, 'refund').mockResolvedValue({ id: `re_${card.reference}`, status: 'pending' });

    const preview = await asAdmin.get(`/api/v1/departures/${t.departure.id}/cancel-preview`).expect(200);
    expect(preview.body.bookings.map((x) => [x.reference, x.refundAmount])).toEqual([
      [card.reference, '2900.00'],
      [cash.reference, '1450.00'],
      [unpaid.reference, '0.00'],
    ]);
    expect(await statusOf(card.id)).toBe('CONFIRMED'); // the preview changes nothing

    const res = await asAdmin.post(`/api/v1/departures/${t.departure.id}/cancel`).send({ reason: 'The hotel closed' }).expect(200);
    expect(res.body.departure.status).toBe('CANCELLED');
    expect(res.body.message).toMatch(/3 bookings were cancelled with a full refund/);
    expect(refund).toHaveBeenCalledWith(`pi_${card.reference}`, 290000);
    const refunds = Object.fromEntries(res.body.bookings.map((x) => [x.reference, x.refund]));
    expect(refunds[card.reference]).toMatchObject({ method: 'CARD', amount: '2900.00', refundStatus: 'PENDING' });
    expect(refunds[cash.reference]).toMatchObject({ method: 'CASH', amount: '1450.00', refundStatus: 'PENDING' });
    expect(refunds[unpaid.reference]).toBeNull();
    for (const bk of [card, cash, unpaid]) expect(await statusOf(bk.id)).toBe('CANCELLED');

    for (const customer of [a, b, c]) {
      const mail = await waitFor(() => mailer.sent.find((m) => m.to === customer.email && /has been cancelled/.test(m.subject)));
      expect(mail.text).toMatch(/we had to cancel this departure .*\(The hotel closed\)/);
    }
    expect(mailer.sent.find((m) => m.to === a.email && /has been cancelled/.test(m.subject)).text).toMatch(/refund of \$2,900\.00, paid to the card/);

    const search = await request(app).get('/api/v1/search?destination=Paris%20(m02cxl)').expect(200);
    expect(search.body.results).toEqual([]);
    await request(app).get(`/api/v1/departures/${t.departure.id}`).expect(404);
  });

  test('TC-CAT-05-02: a departure with no bookings is cancelled without emails; an agent cannot cancel; a departed one cannot be cancelled', async () => {
    const t = await f.trip({ name: 'Empty', departures: [['2027-09-10', '2027-09-15']] });
    const before = mailer.sent.length;
    const res = await asAdmin.post(`/api/v1/departures/${t.departure.id}/cancel`).send({ reason: 'Not enough interest' }).expect(200);
    expect(res.body).toMatchObject({ bookings: [], message: 'Departure cancelled. It had no bookings.' });
    expect(mailer.sent.length).toBe(before);
    const pkg = await request(app).get(`/api/v1/packages/${t.pkg.id}`).expect(200);
    expect(pkg.body.package.departures).toEqual([]);

    const agent = await f.loggedIn(app, await f.staff('AGENT'));
    await agent.post(`/api/v1/departures/${t.departure.id}/cancel`).send({ reason: 'Nope nope' }).expect(403);
    const old = await f.trip({ name: 'Left', departures: [['2027-02-20', '2027-02-25']] });
    expect((await asAdmin.post(`/api/v1/departures/${old.departure.id}/cancel`).send({ reason: 'Too late' }).expect(409)).body.error).toMatch(/already left/);
  });
});
