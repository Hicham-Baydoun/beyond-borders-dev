// ENH-10 (KAN-115): the agency replies to reviews. Public under the review, one email per reply, hidden reviews
// hide their reply and cannot be replied to, every new or changed reply is in the audit log.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m09replies');
const supertest = require('supertest');

let trip;
let asAdmin;
let asAgent;
let good;
let bad;
beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ name: 'Istanbul' });
  asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
  asAgent = await f.loggedIn(app, await f.staff('AGENT'));
  const rana = await f.customer({ fullName: 'Rana Khoury' });
  const asRana = await f.loggedIn(app, rana);
  const review = async (rating, comment) => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'COMPLETED' });
    return (await asRana.post('/api/v1/reviews').send({ reference: b.reference, rating, comment }).expect(201)).body
      .review;
  };
  good = await review(2, 'The hotel was far from the center.');
  bad = await review(1, 'Rude words here');
  await asAdmin.patch(`/api/v1/reviews/${bad.id}`).send({ hidden: true }).expect(200);
});
afterAll(async () => {
  await prisma.emailMessage.deleteMany({
    where: { dedupeKey: { in: [`review-reply:${good.id}`, `review-reply:${bad.id}`] } },
  });
  await f.cleanup();
  await prisma.$disconnect();
});

const publicReviews = async () =>
  (await supertest(app).get(`/api/v1/packages/${trip.pkg.id}/reviews`).expect(200)).body.reviews;
const emailsFor = (id) => prisma.emailMessage.findMany({ where: { dedupeKey: `review-reply:${id}` } });
const waitFor = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
};

describe('ENH-10 agency replies to reviews', () => {
  test('TC-ENH-10-01: a reply appears under the review on the package page right after it is saved, and the customer is emailed', async () => {
    const res = await asAdmin
      .put(`/api/v1/reviews/${good.id}/reply`)
      .send({ reply: 'Thank you, Rana. We now offer a central hotel on this trip.' })
      .expect(200);
    expect(res.body.message).toBe('Reply published. The customer is told by email.');
    const shown = (await publicReviews()).find((r) => r.id === good.id);
    expect(shown).toMatchObject({
      reply: 'Thank you, Rana. We now offer a central hotel on this trip.',
      repliedAt: expect.any(String),
    });
    const [email] = await waitFor(async () => ((await emailsFor(good.id)).length ? emailsFor(good.id) : null));
    expect(email.subject).toBe(`Beyond Borders replied to your review of ${trip.pkg.title}`);
    expect(email.bodyText).toContain('We now offer a central hotel on this trip.');
  });

  test('TC-ENH-10-02: editing a reply sends no second email, and both are in the audit log', async () => {
    const res = await asAdmin
      .put(`/api/v1/reviews/${good.id}/reply`)
      .send({ reply: 'Thank you, Rana. A central hotel is now included.' })
      .expect(200);
    expect(res.body.message).toBe('Reply updated.');
    await new Promise((r) => setTimeout(r, 300));
    expect(await emailsFor(good.id)).toHaveLength(1);
    expect((await publicReviews()).find((r) => r.id === good.id).reply).toBe(
      'Thank you, Rana. A central hotel is now included.',
    );
    const audit = await prisma.auditLogEntry.findMany({
      where: {
        action: { in: ['review.replied', 'review.reply_edited'] },
        details: { path: ['reviewId'], equals: good.id },
      },
    });
    expect(audit.map((a) => a.action).sort()).toEqual(['review.replied', 'review.reply_edited']);
  });

  test('replying to a hidden review is refused, and a hidden review hides its reply', async () => {
    const refused = await asAdmin
      .put(`/api/v1/reviews/${bad.id}/reply`)
      .send({ reply: 'Sorry to hear that.' })
      .expect(409);
    expect(refused.body.error).toBe(
      'This review is hidden, so it cannot be replied to. Show it again first if the reply should be public.',
    );
    await asAdmin.patch(`/api/v1/reviews/${good.id}`).send({ hidden: true }).expect(200);
    expect((await publicReviews()).find((r) => r.id === good.id)).toBeUndefined();
    await asAdmin.patch(`/api/v1/reviews/${good.id}`).send({ hidden: false }).expect(200);
  });

  test('only administrators reply; the reply has at most 1,000 characters', async () => {
    await asAgent.put(`/api/v1/reviews/${good.id}/reply`).send({ reply: 'Hi' }).expect(403);
    const long = await asAdmin
      .put(`/api/v1/reviews/${good.id}/reply`)
      .send({ reply: 'x'.repeat(1001) })
      .expect(400);
    expect(long.body.details.reply).toEqual(['The reply can have at most 1,000 characters.']);
  });
});
