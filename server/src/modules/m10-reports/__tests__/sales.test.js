// FR-REP-01: sales by day, month and destination: confirmed bookings, sales and refunds; branch scoping (BRN-04).
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m10sales');
const at = (iso) => new Date(iso); // payments are dated at noon UTC: the same calendar day in Beirut

let hamra;
let tripoli;
let asAdmin;
let asLayla;
beforeAll(async () => {
  await f.cleanup();
  hamra = await f.branch(`Hamra ${f.label}`);
  tripoli = await f.branch(`Tripoli ${f.label}`);
  asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  asLayla = await f.loggedIn(app, await f.staff('ADMINISTRATOR', { branchId: hamra.id }));
  const rana = await f.customer();
  const istanbul = await f.trip({ name: 'Istanbul', price: 650 });
  const paris = await f.trip({ name: 'Paris', price: 1450 });
  const paid = async (trip, branchId, amount, when, refund) => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED', total: amount, holdUntil: at('2031-01-01T00:00:00Z') });
    await prisma.booking.update({ where: { id: b.id }, data: { branchId } });
    await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount, receiptNo: 'R', paidOn: at(when) } });
    if (refund) await prisma.payment.create({ data: { bookingId: b.id, type: 'REFUND', method: 'CASH', amount: refund.amount, refundStatus: refund.status, paidOn: at(refund.when) } });
  };
  // March 2031: Hamra 650 (Mar 3) + 1450 (Mar 3), Tripoli 650 (Mar 20) refunded 585 completed (Mar 25), online 1450 (Mar 31)
  await paid(istanbul, hamra.id, 650, '2031-03-03T12:00:00Z');
  await paid(paris, hamra.id, 1450, '2031-03-03T12:00:00Z');
  await paid(istanbul, tripoli.id, 650, '2031-03-20T12:00:00Z', { amount: 585, status: 'COMPLETED', when: '2031-03-25T12:00:00Z' });
  await paid(paris, null, 1450, '2031-03-31T12:00:00Z', { amount: 1305, status: 'PENDING', when: '2031-03-31T12:00:00Z' });
  // Outside March: never counted.
  await paid(paris, hamra.id, 1450, '2031-04-01T12:00:00Z');
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

const report = (as, q) => as.get(`/api/v1/reports/sales?from=2031-03-01&to=2031-03-31&${q}`).expect(200).then((r) => r.body.report);

describe('FR-REP-01 sales report', () => {
  test('TC-REP-01-01: March by month: 4 confirmed bookings, $4,200.00 sales, $585.00 refunds (pending refunds and April excluded)', async () => {
    const r = await report(asAdmin, 'groupBy=month');
    expect(r.rows).toEqual([{ key: '2031-03', bookings: 4, sales: '4200.00', extras: '0.00', refunds: '585.00' }]);
    expect(r.totals).toEqual({ key: 'Total', bookings: 4, sales: '4200.00', extras: '0.00', refunds: '585.00' });
  });

  test('TC-REP-01-02: by day and by destination the lines add up to the same totals', async () => {
    const byDay = await report(asAdmin, 'groupBy=day');
    expect(byDay.rows.map((x) => x.key)).toEqual(['2031-03-03', '2031-03-20', '2031-03-25', '2031-03-31']);
    expect(byDay.totals).toMatchObject({ sales: '4200.00', refunds: '585.00' });
    const byDest = await report(asAdmin, 'groupBy=destination');
    expect(byDest.rows.map((x) => [x.key, x.sales])).toEqual([['Istanbul (m10sales)', '1300.00'], ['Paris (m10sales)', '2900.00']]);
    expect(byDest.totals.sales).toBe('4200.00');
  });

  test('an empty period says so with $0.00 totals', async () => {
    const r = await asAdmin.get('/api/v1/reports/sales?from=2031-01-01&to=2031-01-31&groupBy=month').expect(200);
    expect(r.body.report).toMatchObject({ rows: [], empty: 'No sales in this period.', totals: { sales: '0.00', refunds: '0.00', bookings: 0 } });
  });

  test('a branch administrator only ever sees their branch; a super admin can filter by branch or online', async () => {
    expect((await report(asLayla, 'groupBy=month')).totals).toMatchObject({ bookings: 2, sales: '2100.00', refunds: '0.00' });
    expect((await report(asLayla, `groupBy=month&branchId=${tripoli.id}`)).totals.sales).toBe('2100.00'); // can't widen it
    expect((await report(asAdmin, `groupBy=month&branchId=${tripoli.id}`)).totals).toMatchObject({ sales: '650.00', refunds: '585.00' });
    expect((await report(asAdmin, 'groupBy=month&branchId=online')).totals.sales).toBe('1450.00');
  });

  test('bad periods are refused; agents get 403', async () => {
    await asAdmin.get('/api/v1/reports/sales?from=2031-03-31&to=2031-03-01').expect(400);
    await asAdmin.get('/api/v1/reports/sales?from=2031-03-01&to=2031-03-31&groupBy=week').expect(400);
    await (await f.loggedIn(app, await f.staff('AGENT'))).get('/api/v1/reports/sales?from=2031-03-01&to=2031-03-31').expect(403);
  });
});

test('agent sales and refunds reconcile with the scoped sales report', async () => {
  for (const user of [asAdmin, asLayla]) {
    const period = '?from=2031-03-01&to=2031-03-31';
    const byAgent = await user.get('/api/v1/reports/agents' + period).expect(200);
    const sales = await user.get('/api/v1/reports/sales' + period).expect(200);
    expect(byAgent.body.report.totals.sales).toBe(sales.body.report.totals.sales);
    expect(byAgent.body.report.totals.refunds).toBe(sales.body.report.totals.refunds);
  }
});
