// ENH-09 (KAN-114): "How was your trip?" the day after the return, one reminder a week later, never more.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { Events, emit } = require('../../../lib/eventBus');
const bookings = require('../../m04-booking/service');
const notifications = require('../service');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
jest.setTimeout(20000); // the completion job also completes old bookings of other test files
const f = fixtures('m08reviewreq');

let trip;
let rana;
let asRana;
let asAdmin;
const ids = [];
beforeAll(async () => {
  await f.cleanup();
  // Its own dates, so the completion job only finds this file's bookings on that day.
  trip = await f.trip({ name: 'Istanbul', departures: [['2041-03-02', '2041-03-06']] });
  rana = await f.customer({ fullName: 'Rana Khoury' });
  asRana = await f.loggedIn(app, rana);
  asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
});
afterEach(() => clock.reset());
afterAll(async () => {
  await prisma.emailMessage.deleteMany({
    where: { OR: ids.flatMap((id) => [{ dedupeKey: `review-request:${id}` }, { dedupeKey: `review-reminder:${id}` }]) },
  });
  await asAdmin.patch('/api/v1/admin/settings').send({ reviewEmails: true });
  await f.cleanup();
  await prisma.$disconnect();
});

const emails = (prefix, id) => prisma.emailMessage.findMany({ where: { dedupeKey: `${prefix}:${id}` } });
const settle = () => new Promise((r) => setTimeout(r, 400));
// The completion job completes every old confirmed booking in the test database too, so the emails can take a
// moment: wait until they are there (or 8 seconds have passed).
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v || Date.now() > end) return v;
    await new Promise((r) => setTimeout(r, 100));
  }
};
const completed = async () => {
  const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED' });
  ids.push(b.id);
  return b;
};

describe('ENH-09 review request email', () => {
  test('TC-ENH-09-01: completing a booking queues exactly one email, even when the completion job runs twice', async () => {
    const b = await completed();
    clock.setNow(new Date('2041-03-07T06:00:00Z')); // the day after the return
    await bookings.completeFinishedTrips();
    await bookings.completeFinishedTrips();
    emit(Events.BOOKING_COMPLETED, { bookingId: b.id, reference: b.reference }); // a repeated event, too
    await until(async () => (await emails('review-request', b.id)).length > 0);
    await settle();
    const sent = await emails('review-request', b.id);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe('How was your trip to Istanbul (m08reviewreq)?');
    // Five star links to the review form, the clicked star pre-selected (4 stars here).
    expect(sent[0].bodyText).toContain(`/bookings/${b.reference}?rate=4#review`);
    expect(sent[0].bodyText.match(/\?rate=\d#review/g)).toHaveLength(5);
  });

  test('TC-ENH-09-02: the star link opens the review form; submitting follows FR-REV-01', async () => {
    const b = ids[0];
    const { reference } = await prisma.booking.findUnique({ where: { id: b } });
    expect((await asRana.get(`/api/v1/bookings/${reference}/review`).expect(200)).body).toMatchObject({
      canReview: true,
      review: null,
    });
    await asRana.post('/api/v1/reviews').send({ reference, rating: 4 }).expect(201);
  });

  test('no request when the booking already has a review, or when an administrator turned the emails off', async () => {
    const reviewed = await completed();
    await prisma.booking.update({ where: { id: reviewed.id }, data: { status: 'COMPLETED' } });
    await asRana.post('/api/v1/reviews').send({ reference: reviewed.reference, rating: 5 }).expect(201);
    emit(Events.BOOKING_COMPLETED, { bookingId: reviewed.id, reference: reviewed.reference });

    expect(
      (await asAdmin.patch('/api/v1/admin/settings').send({ reviewEmails: false }).expect(200)).body.settings,
    ).toMatchObject({ reviewEmails: false });
    const off = await completed();
    emit(Events.BOOKING_COMPLETED, { bookingId: off.id, reference: off.reference });
    await settle();
    expect(await emails('review-request', reviewed.id)).toHaveLength(0);
    expect(await emails('review-request', off.id)).toHaveLength(0);
    await asAdmin.patch('/api/v1/admin/settings').send({ reviewEmails: true }).expect(200);
  });

  test('TC-ENH-09-03: one reminder 7 days later if there is still no review, and never more; none after a review', async () => {
    const quiet = await completed();
    const reviewedLater = await completed();
    for (const b of [quiet, reviewedLater]) emit(Events.BOOKING_COMPLETED, { bookingId: b.id, reference: b.reference });
    await until(async () => (await emails('review-request', quiet.id)).length > 0 && (await emails('review-request', reviewedLater.id)).length > 0);
    await prisma.booking.update({ where: { id: reviewedLater.id }, data: { status: 'COMPLETED' } });
    await asRana.post('/api/v1/reviews').send({ reference: reviewedLater.reference, rating: 3 }).expect(201);

    clock.setNow(new Date(Date.now() + 6 * 86_400_000)); // 6 days: too early
    await notifications.sendReviewReminders();
    expect(await emails('review-reminder', quiet.id)).toHaveLength(0);

    clock.setNow(new Date(Date.now() + 8 * 86_400_000));
    await notifications.sendReviewReminders();
    await notifications.sendReviewReminders();
    const reminders = await emails('review-reminder', quiet.id);
    expect(reminders).toHaveLength(1);
    expect(reminders[0].subject).toBe('A quick reminder: how was your trip to Istanbul (m08reviewreq)?');
    expect(await emails('review-reminder', reviewedLater.id)).toHaveLength(0);
  });

  test('only administrators see and change the settings', async () => {
    const asAgent = await f.loggedIn(app, await f.staff('AGENT'));
    await asAgent.get('/api/v1/admin/settings').expect(403);
    expect((await asAdmin.get('/api/v1/admin/settings').expect(200)).body.settings).toEqual({ reviewEmails: true, paymentLinkHoldHours: 24 });
  });
});
