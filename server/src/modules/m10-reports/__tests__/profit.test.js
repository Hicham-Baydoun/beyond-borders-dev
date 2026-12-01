// BRN-04 (KAN-99): profit and loss by branch, online and company total.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m10profit');

let hamra;
let tripoli;
let asAdmin;
let asLayla;
let report;
beforeAll(async () => {
  await f.cleanup();
  hamra = await f.branch(`Hamra ${f.label}`);
  tripoli = await f.branch(`Tripoli ${f.label}`);
  const boss = await f.staff('SUPER_ADMIN');
  asAdmin = await f.loggedIn(app, boss);
  asLayla = await f.loggedIn(app, await f.staff('ADMINISTRATOR', { branchId: hamra.id }));
  const rana = await f.customer();
  const istanbul = await f.trip({ name: 'Istanbul', price: 650 });
  const paris = await f.trip({ name: 'Paris', price: 1450 });
  await prisma.departure.update({ where: { id: istanbul.departure.id }, data: { costPerPerson: 480 } }); // Paris: cost missing
  const sold = async (trip, branchId, travelers, total, refund) => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED', travelers, total, holdUntil: new Date('2031-01-01T00:00:00Z') });
    await prisma.booking.update({ where: { id: b.id }, data: { branchId, confirmedAt: new Date('2031-03-05T12:00:00Z') } });
    await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: total, receiptNo: 'R', paidOn: new Date('2031-03-05T12:00:00Z') } });
    if (refund) await prisma.payment.create({ data: { bookingId: b.id, type: 'REFUND', method: 'CASH', amount: refund, refundStatus: 'COMPLETED', paidOn: new Date('2031-03-06T12:00:00Z') } });
  };
  await sold(istanbul, hamra.id, 2, 1300); // Hamra: 1300 sales, cost 960
  await sold(paris, tripoli.id, 1, 1450, 145); // Tripoli: 1450 - 145, cost missing for 1 traveler
  await sold(istanbul, null, 1, 650); // Online: 650, cost 480
  await prisma.branchExpense.create({ data: { branchId: hamra.id, month: new Date('2031-03-01T00:00:00Z'), category: 'RENT', amount: 1200, createdById: boss.id } });
  report = (await asAdmin.get('/api/v1/reports/profit?from=2031-03-01&to=2031-03-31').expect(200)).body.report;
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

const lineOf = (r, name) => r.rows.find((x) => x.key === name);

describe('BRN-04 profit and loss by branch', () => {
  test('each line: revenue, trip costs, gross profit, expenses and net profit (negative when at a loss)', () => {
    expect(lineOf(report, hamra.name)).toMatchObject({ sales: '1300.00', revenue: '1300.00', tripCosts: '960.00', grossProfit: '340.00', expenses: '1200.00', netProfit: '-860.00' });
    expect(lineOf(report, 'Online')).toMatchObject({ sales: '650.00', tripCosts: '480.00', grossProfit: '170.00', expenses: '0.00', netProfit: '170.00' });
  });

  test('a departure without a cost is flagged "cost missing" in its branch line', () => {
    expect(lineOf(report, tripoli.name)).toMatchObject({ revenue: '1305.00', tripCosts: '0.00', costMissing: 1, note: 'Cost missing for 1 traveler' });
  });

  test('the company totals equal the sum of the lines, for every column', () => {
    for (const k of ['sales', 'refunds', 'revenue', 'tripCosts', 'grossProfit', 'expenses', 'netProfit']) {
      const sum = report.rows.reduce((t, r) => t + Math.round(Number(r[k]) * 100), 0) / 100;
      expect([k, Number(report.totals[k])]).toEqual([k, sum]);
    }
  });

  test('a branch administrator who asks for another branch still gets only their own; agents never see profit', async () => {
    const mine = (await asLayla.get(`/api/v1/reports/profit?from=2031-03-01&to=2031-03-31&branchId=${tripoli.id}`).expect(200)).body.report;
    expect(mine.rows.map((r) => r.key)).toEqual([hamra.name]);
    const agent = await f.loggedIn(app, await f.staff('AGENT', { branchId: hamra.id }));
    await agent.get('/api/v1/reports/profit?from=2031-03-01&to=2031-03-31').expect(403);
  });

  test('exports to CSV like the other reports', async () => {
    const res = await asAdmin.get('/api/v1/reports/profit?from=2031-03-01&to=2031-03-31&format=csv').expect(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="Profit_2031-03.csv"');
    expect(res.text).toContain('Branch,Sales,Refunds,Revenue,Trip costs,Gross profit,Expenses,Net profit,Notes');
  });
});
