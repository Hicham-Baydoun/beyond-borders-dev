// Traveler changes after booking (FR-BKG-05) with rooms (ENH-03) and promo codes (ENH-05): the review fixes of #65.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m04chg');
const CODE = 'CAP180-T';

// The departure of f.trip() is 2027-06-12.
const traveler = (fullName, dateOfBirth = '1988-04-02') => ({
  fullName,
  dateOfBirth,
  passportNo: 'LR 1048372',
  passportExpiry: '2030-01-01',
});

let withSingles;
let withChildRate;
let asRana;
let asAgent;
beforeAll(async () => {
  await f.cleanup();
  await prisma.promoCode.deleteMany({ where: { code: CODE } });
  withSingles = await f.trip({ price: 650, places: 30 });
  await prisma.package.update({ where: { id: withSingles.pkg.id }, data: { singleSupplement: 180 } });
  withChildRate = await f.trip({ price: 100, places: 30, name: 'Antalya' });
  await prisma.package.update({ where: { id: withChildRate.pkg.id }, data: { childPercent: 50 } });
  await prisma.promoCode.create({
    data: {
      code: CODE,
      kind: 'AMOUNT',
      value: 180,
      validFrom: new Date('2026-01-01'),
      validTo: new Date('2030-12-31'),
    },
  });
  asRana = await f.loggedIn(app, await f.customer());
  asAgent = await f.loggedIn(app, await f.staff('AGENT'));
});
afterAll(async () => {
  await f.cleanup();
  await prisma.promoCode.deleteMany({ where: { code: CODE } });
  await prisma.$disconnect();
});

// The booking's travelers as the change form sends them, with one date of birth replaced.
async function edit(reference, name, dateOfBirth) {
  const b = (await asAgent.get(`/api/v1/bookings/${reference}`).expect(200)).body.booking;
  return b.travelers.map((t) => ({
    id: t.id,
    fullName: t.fullName,
    dateOfBirth: t.fullName === name ? dateOfBirth : t.dateOfBirth,
    passportNo: 'LR1048372',
    passportExpiry: t.passportExpiry,
  }));
}

test('a new date of birth that needs a bed the room does not have is refused; one that keeps the bed count is fine', async () => {
  // An adult and an infant (under 2 on the departure date) share a single room: the infant needs no bed.
  const booking = (
    await asRana
      .post('/api/v1/bookings')
      .send({
        departureId: withSingles.departure.id,
        travelers: [traveler('Adult One'), traveler('Baby One', '2026-08-01')],
        rooms: [{ type: 'SINGLE', travelers: [0, 1] }],
      })
      .expect(201)
  ).body.booking;

  const refused = await asAgent
    .patch(`/api/v1/bookings/${booking.reference}/travelers`)
    .send({ travelers: await edit(booking.reference, 'Baby One', '1990-05-05') })
    .expect(400);
  expect(refused.body.error).toMatch(/room 1 \(single\) would need 2 beds but has 1/);

  await asAgent
    .patch(`/api/v1/bookings/${booking.reference}/travelers`)
    .send({ travelers: await edit(booking.reference, 'Baby One', '2026-07-01') })
    .expect(200);
});

test('a fixed promo discount is capped at the new trip amount, so the total never goes below zero', async () => {
  // 2 adults at $100 = $200, minus the $180 code = $20.
  const booking = (
    await asRana
      .post('/api/v1/bookings')
      .send({
        departureId: withChildRate.departure.id,
        travelers: [traveler('Adult One'), traveler('Adult Two')],
        promoCode: CODE,
      })
      .expect(201)
  ).body.booking;
  expect(booking.totalPrice).toBe('20.00');
  expect(booking.promoDiscount).toBe('180.00');

  // The agent records that the second traveler is 7: $100 + $50 = $150, so only $150 can come off.
  const changed = (
    await asAgent
      .patch(`/api/v1/bookings/${booking.reference}/travelers`)
      .send({ travelers: await edit(booking.reference, 'Adult Two', '2020-01-01') })
      .expect(200)
  ).body.booking;
  expect(changed.totalPrice).toBe('0.00');
  const row = await prisma.booking.findUnique({ where: { reference: booking.reference } });
  expect(row.promoDiscount.toFixed(2)).toBe('150.00');
  expect(row.totalPrice.toFixed(2)).toBe('0.00');
});
