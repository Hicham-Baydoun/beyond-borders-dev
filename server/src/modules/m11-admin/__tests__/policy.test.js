// FR-ADM-04: change the cancellation policy; a change applies only to bookings made after it.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m11policy');

// The rule sets this file saves are dated in 2031, so they can't change other test files' bookings.
const ERA = { gte: new Date('2031-01-01T00:00:00Z'), lt: new Date('2032-01-01T00:00:00Z') };
const NEW_RULES = [
  { minDaysBefore: 30, maxDaysBefore: null, refundPercent: 80 },
  { minDaysBefore: 15, maxDaysBefore: 29, refundPercent: 50 },
  { minDaysBefore: 0, maxDaysBefore: 14, refundPercent: 0 },
];

let admin;
beforeAll(async () => {
  await f.cleanup();
  await prisma.cancellationRule.deleteMany({ where: { validFrom: ERA } });
  admin = await f.staff('SUPER_ADMIN', { fullName: 'Policy Admin' });
});
afterEach(() => clock.reset());
afterAll(async () => {
  await prisma.cancellationRule.deleteMany({ where: { validFrom: ERA } });
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-ADM-04 cancellation policy', () => {
  test('TC-ADM-04-01: booking A (before the change) keeps 90%, booking B (after) gets 80%', async () => {
    const t = await f.trip({ price: 725, departures: [['2031-06-12', '2031-06-16']] });
    const rana = await f.customer();
    const paid = async (createdAt) => {
      const b = await f.booking({ departure: t.departure, customerId: rana.id, status: 'CONFIRMED', travelers: 2, total: 1450, holdUntil: new Date('2031-01-01T00:00:00Z') });
      await prisma.booking.update({ where: { id: b.id }, data: { createdAt: new Date(createdAt) } });
      await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: 1450, receiptNo: 'R-POL' } });
      return b;
    };
    const a = await paid('2031-03-05T09:00:00Z');

    clock.setNow('2031-03-10T09:00:00Z');
    const asAdmin = await f.loggedIn(app, admin);
    const res = await asAdmin.put('/api/v1/admin/cancellation-policy').send({ rules: NEW_RULES }).expect(200);
    expect(res.body.current.rules).toEqual([...NEW_RULES].sort((x, y) => x.minDaysBefore - y.minDaysBefore));
    expect(res.body.history.length).toBeGreaterThanOrEqual(1);

    const b = await paid('2031-03-11T09:00:00Z');
    clock.setNow('2031-03-12T09:00:00Z');
    const asRana = await f.loggedIn(app, rana);
    expect((await asRana.get(`/api/v1/bookings/${a.reference}/refund-quote`).expect(200)).body.quote).toMatchObject({ percent: 90, refundAmount: '1305.00' });
    expect((await asRana.get(`/api/v1/bookings/${b.reference}/refund-quote`).expect(200)).body.quote).toMatchObject({ percent: 80, refundAmount: '1160.00' });
  });

  test('TC-ADM-04-02: 120% is refused, overlapping or gapped ranges are refused, an agent is denied; nothing changes', async () => {
    clock.setNow('2031-04-01T09:00:00Z');
    const asAdmin = await f.loggedIn(app, admin);
    const before = await prisma.cancellationRule.count();
    const bad = async (rules, message) => {
      const res = await asAdmin.put('/api/v1/admin/cancellation-policy').send({ rules }).expect(400);
      expect(JSON.stringify(res.body.details)).toContain(message);
    };
    await bad([{ minDaysBefore: 0, maxDaysBefore: null, refundPercent: 120 }], 'The refund must be between 0% and 100%.');
    await bad([{ minDaysBefore: 30, maxDaysBefore: null, refundPercent: 90 }, { minDaysBefore: 25, maxDaysBefore: 35, refundPercent: 50 }, { minDaysBefore: 0, maxDaysBefore: 24, refundPercent: 0 }], 'The day ranges cannot overlap.');
    await bad([{ minDaysBefore: 30, maxDaysBefore: null, refundPercent: 90 }, { minDaysBefore: 0, maxDaysBefore: 14, refundPercent: 0 }], 'The day ranges must cover every day from 0 upward, with no gaps.');
    await bad([], 'Add at least one rule.');
    const agent = await f.loggedIn(app, await f.staff('AGENT'));
    await agent.put('/api/v1/admin/cancellation-policy').send({ rules: NEW_RULES }).expect(403);
    await agent.get('/api/v1/admin/cancellation-policy').expect(403);
    const branchAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
    await branchAdmin.get('/api/v1/admin/cancellation-policy').expect(200); // can read
    await branchAdmin.put('/api/v1/admin/cancellation-policy').send({ rules: NEW_RULES }).expect(403); // head office only
    expect(await prisma.cancellationRule.count()).toBe(before);
  });
});
