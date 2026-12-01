// FR-REP-02: cancellations and refunds for a period (both ends included).
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m10cxl');

let asAdmin;
beforeAll(async () => {
  await f.cleanup();
  asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  const t = await f.trip({ price: 1300 });
  const karim = await f.customer({ fullName: 'Karim Haddad' });
  const cancelled = async (when, reason, refund) => {
    const b = await f.booking({ departure: t.departure, customerId: karim.id, status: 'CANCELLED', total: 1300, holdUntil: new Date('2031-01-01T00:00:00Z') });
    await prisma.booking.update({ where: { id: b.id }, data: { cancelledAt: new Date(when), cancelReason: reason } });
    if (refund) await prisma.payment.create({ data: { bookingId: b.id, type: 'REFUND', method: refund.method, amount: refund.amount, refundStatus: refund.status } });
    return b;
  };
  await cancelled('2031-03-01T08:00:00Z', 'Flight changed, cannot travel', { method: 'CARD', amount: 1170, status: 'COMPLETED' });
  await cancelled('2031-03-31T18:00:00Z', 'Ill', { method: 'CASH', amount: 650, status: 'PENDING' });
  await cancelled('2031-03-15T10:00:00Z', 'Changed mind', null);
  await cancelled('2031-04-01T10:00:00Z', 'Too late for March', { method: 'CARD', amount: 100, status: 'COMPLETED' });
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-REP-02 cancellations report', () => {
  test('TC-REP-02-01/02: March has 3 lines (Mar 1 and Mar 31 included, Apr 1 not) with all columns, and the totals match', async () => {
    const r = (await asAdmin.get('/api/v1/reports/cancellations?from=2031-03-01&to=2031-03-31').expect(200)).body.report;
    expect(r.rows.map((x) => [x.cancelledOn, x.reason, x.refund, x.method, x.refundStatus])).toEqual([
      ['2031-03-01', 'Flight changed, cannot travel', '1170.00', 'Card', 'Completed'],
      ['2031-03-15', 'Changed mind', '0.00', '', 'No refund'],
      ['2031-03-31', 'Ill', '650.00', 'Cash', 'Pending'],
    ]);
    expect(r.rows[0]).toMatchObject({ customer: 'Karim Haddad' });
    expect(r).toMatchObject({ refunded: '1170.00', pending: '650.00' });
  });

  test('an end date before the start date is refused', async () => {
    const res = await asAdmin.get('/api/v1/reports/cancellations?from=2031-03-31&to=2031-03-01').expect(400);
    expect(JSON.stringify(res.body)).toContain('The end date must be after the start date.');
  });
});
