// FR-REV-02 (KAN-61): administrators hide inappropriate reviews; hidden ones leave the page and the average.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m09moderation');
const supertest = require('supertest');

let trip;
let asAdmin;
let asNour;
let reviews;
beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ name: 'Istanbul' });
  asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  asNour = await f.loggedIn(app, await f.staff('AGENT', { fullName: 'Nour Agent' }));
  const rana = await f.customer({ fullName: 'Rana Khoury' });
  const asRana = await f.loggedIn(app, rana);
  reviews = {};
  for (const rating of [5, 4, 4, 1]) {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'COMPLETED' });
    const r = await asRana.post('/api/v1/reviews').send({ reference: b.reference, rating, comment: rating === 1 ? 'Rude words here' : undefined }).expect(201);
    reviews[rating === 1 ? 'bad' : `r${Object.keys(reviews).length}`] = { id: r.body.review.id, reference: b.reference };
  }
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

const publicPage = async () => (await supertest(app).get(`/api/v1/packages/${trip.pkg.id}/reviews`).expect(200)).body;

describe('FR-REV-02 hiding reviews', () => {
  test('TC-REV-02-01: hiding the 1-star review leaves 3 reviews averaging 4.3; showing it again gives 4 and 3.5', async () => {
    expect(await publicPage()).toMatchObject({ reviewCount: 4, averageRating: 3.5 });

    const hide = await asAdmin.patch(`/api/v1/reviews/${reviews.bad.id}`).send({ hidden: true }).expect(200);
    expect(hide.body).toMatchObject({ review: { hidden: true }, message: 'The review is hidden.' });
    const page = await publicPage();
    expect(page).toMatchObject({ reviewCount: 3, averageRating: 4.3 });
    expect(page.reviews.map((r) => r.id)).not.toContain(reviews.bad.id);

    await asAdmin.patch(`/api/v1/reviews/${reviews.bad.id}`).send({ hidden: false }).expect(200);
    expect(await publicPage()).toMatchObject({ reviewCount: 4, averageRating: 3.5 });
    expect(await prisma.review.count({ where: { id: reviews.bad.id } })).toBe(1); // never deleted
  });

  test('TC-REV-02-02: an agent or a branch administrator gets 403 and the review stays visible', async () => {
    await asNour.patch(`/api/v1/reviews/${reviews.bad.id}`).send({ hidden: true }).expect(403);
    await asNour.get('/api/v1/admin/reviews').expect(403);
    const asBranchAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
    await asBranchAdmin.patch(`/api/v1/reviews/${reviews.bad.id}`).send({ hidden: true }).expect(403);
    await asBranchAdmin.get('/api/v1/admin/reviews').expect(403);
    expect((await prisma.review.findUnique({ where: { id: reviews.bad.id } })).hidden).toBe(false);
  });

  test('the moderation list shows trip, customer, reference and status, and filters by hidden', async () => {
    await asAdmin.patch(`/api/v1/reviews/${reviews.bad.id}`).send({ hidden: true }).expect(200);
    const all = (await asAdmin.get('/api/v1/admin/reviews').expect(200)).body.reviews.filter((r) => r.packageId === trip.pkg.id);
    expect(all).toHaveLength(4);
    expect(all.find((r) => r.id === reviews.bad.id)).toMatchObject({ customerName: 'Rana Khoury', reference: reviews.bad.reference, packageTitle: trip.pkg.title, rating: 1, hidden: true });
    const hidden = (await asAdmin.get('/api/v1/admin/reviews?hidden=true').expect(200)).body.reviews.filter((r) => r.packageId === trip.pkg.id);
    expect(hidden.map((r) => r.id)).toEqual([reviews.bad.id]);
    await asAdmin.get('/api/v1/admin/reviews?hidden=maybe').expect(400);
  });

  test('hiding and showing are in the audit log; a missing review is 404; hidden must be true or false', async () => {
    let actions = [];
    for (let i = 0; i < 20 && actions.length < 3; i += 1) {
      actions = (await prisma.auditLogEntry.findMany({ where: { entityId: reviews.bad.reference, action: { in: ['review.hidden', 'review.shown'] } } })).map((a) => a.action);
      if (actions.length < 3) await new Promise((r) => setTimeout(r, 50));
    }
    expect(actions.sort()).toEqual(['review.hidden', 'review.hidden', 'review.shown']);
    await asAdmin.patch('/api/v1/reviews/999999999').send({ hidden: true }).expect(404);
    await asAdmin.patch(`/api/v1/reviews/${reviews.bad.id}`).send({ hidden: 'yes' }).expect(400);
  });
});
