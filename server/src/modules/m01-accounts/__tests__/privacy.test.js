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

test('a mistyped password when closing the account says so and keeps the customer logged in (400, not 401)', async () => {
  const customer = await f.customer();
  const agent = await f.loggedIn(app, customer);
  const res = await agent.delete('/api/v1/profile').send({ password: 'not-my-password-1' }).expect(400);
  expect(res.body.details.password).toEqual(['This password is not right.']);
  await agent.get('/api/v1/auth/me').expect(200);
  expect((await prisma.customer.findUnique({ where: { id: customer.id } })).deletedAt).toBeNull();
});
