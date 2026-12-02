// ENH-01 (KAN-106): waiting list for full departures. Freed places are offered in order, held for 12 hours, expire
// on the staging clock and move on; a booking through the offer marks the entry BOOKED.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const bookings = require('../service');
const waitlist = require('../waitlist');
const { idle } = require('../../../lib/eventBus');
const mailer = require('../../../lib/mailer');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m04waitlist');
// A fixed day before every 2027 departure of this file, so the tests do not depend on today's date.
const BASE = new Date('2027-03-01T09:00:00Z');

const traveler = (fullName) => ({
  fullName,
  dateOfBirth: '1988-04-02',
  passportNo: 'LR 1048372',
  passportExpiry: '2030-01-01',
});
const people = (n) => Array.from({ length: n }, (_, i) => traveler(`Traveler ${i + 1}`));

let trip;
let holder;
let asHolder;
let asRana;
let asSami;
let asMona;
let asAgent;
let ranaId;
let samiId;
let monaId;
beforeAll(async () => {
  clock.setNow(BASE);
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 20 });
  holder = await f.customer({ fullName: 'Full Holder' });
  asHolder = await f.loggedIn(app, holder);
  const rana = await f.customer({ fullName: 'Rana Khoury' });
  const sami = await f.customer({ fullName: 'Sami Haddad' });
  const mona = await f.customer({ fullName: 'Mona Aoun' });
  [ranaId, samiId, monaId] = [rana.id, sami.id, mona.id];
  asRana = await f.loggedIn(app, rana);
  asSami = await f.loggedIn(app, sami);
  asMona = await f.loggedIn(app, mona);
  asAgent = await f.loggedIn(app, await f.staff('AGENT'));
  // 20 of 20 taken: 9 + 9 + 2 confirmed travelers.
  for (const n of [9, 9, 2])
    await f.booking({
      departure: trip.departure,
      customerId: holder.id,
      status: 'CONFIRMED',
      travelers: n,
      total: 650 * n,
      holdUntil: new Date('2030-01-01'),
    });
});
afterEach(() => clock.setNow(BASE));
afterAll(async () => {
  clock.reset();
  await prisma.emailMessage.deleteMany({
    where: { dedupeKey: { startsWith: 'waitlist-offer:' }, recipient: { endsWith: f.domain } },
  });
  await f.cleanup();
  await prisma.$disconnect();
});

const placesLeft = async (as) =>
  (await as.get(`/api/v1/departures/${trip.departure.id}`).expect(200)).body.departure.placesLeft;
const join = (as, travelers) => as.post('/api/v1/waitlist').send({ departureId: trip.departure.id, travelers });
const entryOf = (customerId) =>
  prisma.waitlistEntry.findFirst({ where: { departureId: trip.departure.id, customerId }, orderBy: { id: 'desc' } });

describe('ENH-01 waiting list', () => {
  test('TC-ENH-01-01: a full departure (20 of 20) takes waiting-list entries; joining twice is refused', async () => {
    expect(await placesLeft(asRana)).toBe(0);
    const first = await join(asRana, 3).expect(201); // asks for 3: will not fit 2 freed places
    expect(first.body.entry).toMatchObject({ status: 'WAITING', position: 1, travelers: 3 });
    expect((await join(asSami, 2).expect(201)).body.entry.position).toBe(2);
    expect((await join(asMona, 1).expect(201)).body.entry.position).toBe(3);
    const twice = await join(asRana, 1).expect(409);
    expect(twice.body.error).toBe(
      'You are already on the waiting list for this departure. You can see your place on My bookings.',
    );
    expect((await asRana.get('/api/v1/waitlist').expect(200)).body.entries).toEqual([
      expect.objectContaining({
        status: 'WAITING',
        position: 1,
        departure: expect.objectContaining({ id: trip.departure.id }),
      }),
    ]);
  });

  test('TC-ENH-01-02: cancelling a 2-traveler booking offers the places to the first entry asking for 2 or fewer; others see 0 places for 12 hours', async () => {
    const two = await prisma.booking.findFirst({
      where: { departureId: trip.departure.id, customerId: holder.id, travelers: { some: {} } },
      include: { _count: { select: { travelers: true } } },
      orderBy: { id: 'desc' },
    });
    expect(two._count.travelers).toBe(2);
    await asHolder.post(`/api/v1/bookings/${two.reference}/cancel`).send({ reason: 'Change of plans' }).expect(200);
    await idle(); // every listener (offers, emails) has finished
    expect(await entryOf(ranaId)).toMatchObject({ status: 'WAITING' }); // 3 do not fit
    const sami = await entryOf(samiId);
    expect(sami).toMatchObject({ status: 'OFFERED' });
    expect(sami.offerExpiresAt.getTime() - sami.offeredAt.getTime()).toBe(12 * 3_600_000);
    const [email] = await prisma.emailMessage.findMany({ where: { dedupeKey: `waitlist-offer:${sami.id}` } });
    expect(email.subject).toBe(`Places are free for you: ${trip.pkg.title}`);
    expect(email.status).toBe('SENT');
    // The offer email ends with the offer, so its body is wiped once sent: read what the mailer sent.
    const sent = [...mailer.sent].reverse().find((m) => m.subject === email.subject);
    expect(sent.text).toContain(`/book/${trip.departure.id}?travelers=2`);
    expect(await placesLeft(asMona)).toBe(0); // held for Sami
    const refused = await asMona
      .post('/api/v1/bookings')
      .send({ departureId: trip.departure.id, travelers: people(1) })
      .expect(409);
    expect(refused.body.error).toBe('This departure is full. Choose another date.');
  });

  test('TC-ENH-01-03: an unused offer expires after 12 hours on the staging clock and moves to the next entry', async () => {
    clock.setNow(new Date(clock.now().getTime() + 11 * 3_600_000));
    expect(await waitlist.expireOffers()).toMatchObject({ expired: 0 });
    clock.setNow(new Date(clock.now().getTime() + 13 * 3_600_000));
    expect(await bookings.expireWaitlistOffers()).toMatchObject({ expired: 1, offered: 1 });
    expect(await entryOf(samiId)).toMatchObject({ status: 'EXPIRED' });
    expect(await entryOf(monaId)).toMatchObject({ status: 'OFFERED' }); // Rana's 3 still do not fit
  });

  test('TC-ENH-01-04: a booking made through the offer uses the held places and marks the entry BOOKED', async () => {
    // 2 places are free since Sami's offer ended: 1 is held for Mona. The booking page counts it for her (2), not
    // for anyone else (1).
    expect(await placesLeft(asMona)).toBe(2);
    expect(await placesLeft(asRana)).toBe(1);
    const r = (
      await asMona
        .post('/api/v1/bookings')
        .send({ departureId: trip.departure.id, travelers: people(1) })
        .expect(201)
    ).body.booking;
    const mona = await entryOf(monaId);
    expect(mona).toMatchObject({ status: 'BOOKED' });
    expect(mona.bookingId).toBe((await prisma.booking.findUnique({ where: { reference: r.reference } })).id);
  });

  test('staff see the list and offer places by hand; a customer leaves the list', async () => {
    const list = (await asAgent.get(`/api/v1/departures/${trip.departure.id}/waitlist`).expect(200)).body.entries;
    expect(list.map((e) => [e.customer.fullName, e.status])).toEqual([
      ['Rana Khoury', 'WAITING'],
      ['Sami Haddad', 'EXPIRED'],
      ['Mona Aoun', 'BOOKED'],
    ]);
    const rana = list[0];
    const tooFew = await asAgent.post(`/api/v1/waitlist/${rana.id}/offer`).expect(409);
    expect(tooFew.body.error).toBe(
      'Only 1 place is free, and this customer needs 3. Wait until more places come back.',
    );
    await asRana.delete(`/api/v1/waitlist/${rana.id}`).expect(200);
    expect((await asRana.get('/api/v1/waitlist').expect(200)).body.entries).toEqual([]);
    expect(await entryOf(ranaId)).toMatchObject({ status: 'LEFT' });
  });

  test('a departure with enough places left sends the customer to book instead', async () => {
    const roomy = await f.trip({ price: 650, places: 20, name: 'Antalya' });
    const res = await asRana
      .post('/api/v1/waitlist')
      .send({ departureId: roomy.departure.id, travelers: 2 })
      .expect(409);
    expect(res.body.error).toBe('This departure still has 20 places left. Book them now instead.');
  });
});
