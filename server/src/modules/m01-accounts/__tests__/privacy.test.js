const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');
const f = fixtures('privacy124');
const app = createApp();
afterAll(async () => { await f.cleanup(); await prisma.$disconnect(); });
test('an export is scoped to the signed-in account and contains only masked passports', async () => {
  const mine = await f.customer();
  const other = await f.customer();
  const trip = await f.trip();
  const own = await f.booking({ customerId: mine.id, departure: trip.departure });
  const foreign = await f.booking({ customerId: other.id, departure: trip.departure });
  const agent = await f.loggedIn(app, mine);
  const r = await agent.get('/api/v1/profile/export?format=json&customerId=' + other.id).expect(200);
  expect(r.body.bookings.map(b => b.reference)).toEqual([own.reference]);
  expect(r.text).not.toContain(foreign.reference);
  expect(r.body.bookings[0].travelers[0].passportNo).toMatch(/^\*\*.{3}$/);
  expect(r.text).not.toContain('passportNoEncrypted');
});
