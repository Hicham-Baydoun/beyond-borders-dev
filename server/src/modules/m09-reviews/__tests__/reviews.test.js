// FR-REV-01 (KAN-60): customers review their Completed bookings once; visitors see visible reviews and the average.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');
const { publicName } = require('../service');

const app = createApp();
const f = fixtures('m09reviews');

let trip;
let rana;
let asRana;
let done;
let done2;
let pending;
beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ name: 'Cappadocia' });
  rana = await f.customer({ fullName: 'Rana Khoury' });
  asRana = await f.loggedIn(app, rana);
  done = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'COMPLETED' });
  done2 = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'COMPLETED' });
  pending = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED' });
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-REV-01 writing a review', () => {
  test('a customer rates a completed trip with an optional comment; the booking then shows it', async () => {
    const res = await asRana.post('/api/v1/reviews').send({ reference: done.reference, rating: 5, comment: '  Wonderful guide.  ' }).expect(201);
    expect(res.body.review).toMatchObject({ rating: 5, comment: 'Wonderful guide.' });
    const mine = (await asRana.get(`/api/v1/bookings/${done.reference}/review`).expect(200)).body;
    expect(mine).toMatchObject({ canReview: false, review: { rating: 5 } });
  });

  test('a second review of the same trip is refused', async () => {
    const res = await asRana.post('/api/v1/reviews').send({ reference: done.reference, rating: 3 }).expect(409);
    expect(res.body.error).toBe('You have already reviewed this trip.');
  });

  test('a trip that is not completed yet cannot be reviewed', async () => {
    const res = await asRana.post('/api/v1/reviews').send({ reference: pending.reference, rating: 4 }).expect(409);
    expect(res.body.error).toBe('You can review a trip after it is completed.');
    expect((await asRana.get(`/api/v1/bookings/${pending.reference}/review`).expect(200)).body).toEqual({ review: null, canReview: false });
  });

  test('ratings outside 1-5, decimals and long comments are refused', async () => {
    for (const rating of [0, 6, 3.5, 'x']) await asRana.post('/api/v1/reviews').send({ reference: done2.reference, rating }).expect(400);
    await asRana.post('/api/v1/reviews').send({ reference: done2.reference, rating: 4, comment: 'a'.repeat(1001) }).expect(400);
  });

  test("another customer's booking looks like it does not exist; staff cannot post reviews", async () => {
    const other = await f.loggedIn(app, await f.customer());
    await other.post('/api/v1/reviews').send({ reference: done2.reference, rating: 1 }).expect(404);
    const agent = await f.loggedIn(app, await f.staff('AGENT'));
    await agent.post('/api/v1/reviews').send({ reference: done2.reference, rating: 1 }).expect(403);
  });

  test('the review is recorded in the audit log', async () => {
    let row = null;
    for (let i = 0; i < 20 && !row; i += 1) {
      row = await prisma.auditLogEntry.findFirst({ where: { action: 'review.added', entity: 'booking', entityId: done.reference } });
      if (!row) await new Promise((r) => setTimeout(r, 50));
    }
    expect(row).toMatchObject({ actorType: 'CUSTOMER', actorId: rana.id, actorName: 'Rana Khoury' });
  });
});

describe('FR-SRC-03 reviews on the trip page', () => {
  beforeAll(async () => {
    await asRana.post('/api/v1/reviews').send({ reference: done2.reference, rating: 4 }).expect(201);
  });

  test('visitors see visible reviews with first name and last initial, and the average to one decimal', async () => {
    const res = await request().get(`/api/v1/packages/${trip.pkg.id}/reviews`).expect(200);
    expect(res.body).toMatchObject({ averageRating: 4.5, reviewCount: 2 });
    expect(res.body.reviews.map((r) => r.author)).toEqual(['Rana K.', 'Rana K.']);
    expect(JSON.stringify(res.body)).not.toContain('Khoury');
  });

  test('hidden reviews do not count and are not shown', async () => {
    await prisma.review.updateMany({ where: { bookingId: done2.id }, data: { hidden: true } });
    const res = await request().get(`/api/v1/packages/${trip.pkg.id}/reviews`).expect(200);
    expect(res.body).toMatchObject({ averageRating: 5, reviewCount: 1 });
    expect(res.body.reviews).toHaveLength(1);
    await prisma.review.updateMany({ where: { bookingId: done2.id }, data: { hidden: false } });
  });

  test('the package details carry the real rating', async () => {
    const res = await request().get(`/api/v1/packages/${trip.pkg.id}`).expect(200);
    expect(res.body.package ?? res.body).toMatchObject({ averageRating: 4.5, reviewCount: 2 });
  });
});

test('publicName keeps the first name and the last initial only', () => {
  expect(publicName('Rana Khoury')).toBe('Rana K.');
  expect(publicName('Jean Paul el Hage')).toBe('Jean H.');
  expect(publicName('Rana')).toBe('Rana');
  expect(publicName('')).toBe('Traveler');
});

function request() {
  return require('supertest')(app);
}
