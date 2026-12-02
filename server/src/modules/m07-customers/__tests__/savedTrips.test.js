// ENH-08 (KAN-113): saved trips, and email alerts for new dates and price drops (at most one a week per trip).
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { Events, emit, idle } = require('../../../lib/eventBus');
const customers = require('../service');
const { weekOf } = require('../savedTrips');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m07saved');

// A Monday at the agency. Requests stay on that morning (a session ends after 30 idle minutes of this clock); later
// weeks are reached through the daily job and catalog events, which need no session.
const MONDAY = '2041-03-04';
const at = (day, time = '09:00') => new Date(`${day}T${time}:00Z`);

let tripA; // $1,000 per person
let tripB; // $500 per person
let rana; // alerts on for trip A
let mona; // trip A with alerts off, trip B with alerts on
let asRana;
let asMona;
let asAdmin;
let asAgent;
beforeAll(async () => {
  await f.cleanup();
  clock.setNow(at(MONDAY)); // before logging in: sessions end after 30 idle minutes of this clock
  tripA = await f.trip({ name: 'Cappadocia', price: 1000, departures: [['2041-06-10', '2041-06-15']] });
  tripB = await f.trip({ name: 'Petra', price: 500, departures: [['2041-05-02', '2041-05-06']] });
  rana = await f.customer({ fullName: 'Rana Khoury' });
  mona = await f.customer({ fullName: 'Mona Haddad' });
  asRana = await f.loggedIn(app, rana);
  asMona = await f.loggedIn(app, mona);
  asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  asAgent = await f.loggedIn(app, await f.staff('AGENT'));
});
afterAll(async () => {
  clock.reset();
  await prisma.emailMessage.deleteMany({ where: { dedupeKey: { startsWith: 'saved-trip:' }, recipient: { endsWith: f.domain } } });
  await f.cleanup(); // saved trips go with their customers and packages (ON DELETE CASCADE)
  await prisma.$disconnect();
});

const alertsTo = (customer, trip) =>
  prisma.emailMessage.findMany({ where: { dedupeKey: { startsWith: `saved-trip:${customer.id}:${trip.pkg.id}:` } }, orderBy: { id: 'asc' } });
const savedRow = (customer, trip) => prisma.savedPackage.findUnique({ where: { customerId_packageId: { customerId: customer.id, packageId: trip.pkg.id } } });
const discount = (trip, value) =>
  asAdmin.post(`/api/v1/packages/${trip.pkg.id}/promotions`).send({ name: `Spring ${value}%`, type: 'DISCOUNT', value, startDate: '2041-03-01', endDate: '2041-03-31' }).expect(201);
// The "Stop alerts" link of an email: ?id=..&t=..
const stopLink = (email) => {
  const m = email.bodyText.match(/\/saved-trips\/alerts-off\?id=(\d+)&t=([A-Za-z0-9_-]{43})/);
  return { id: Number(m[1]), token: m[2] };
};

describe('ENH-08 saved trips', () => {
  test('TC-ENH-08-01: a customer saves and unsaves a trip; the list shows its next departure and today\'s price', async () => {
    const saved = (await asRana.put(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(200)).body.trip;
    expect(saved).toMatchObject({ packageId: tripA.pkg.id, alerts: false, available: true });
    await asRana.put(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(200); // twice (two tabs) keeps one
    expect(await prisma.savedPackage.count({ where: { customerId: rana.id } })).toBe(1);

    const { trips, gone } = (await asRana.get('/api/v1/saved-trips').expect(200)).body;
    expect(gone).toEqual([]);
    expect(trips).toHaveLength(1);
    expect(trips[0]).toMatchObject({
      packageId: tripA.pkg.id,
      title: tripA.pkg.title,
      destination: { name: tripA.destination.name, country: 'Turkey' },
      nextDeparture: { id: tripA.departure.id, departureDate: '2041-06-10', returnDate: '2041-06-15', placesLeft: 20, pricePerPerson: '1000.00' },
      fromPrice: { pricePerPerson: '1000.00' },
    });
    expect((await asRana.get('/api/v1/saved-trips/ids').expect(200)).body.packageIds).toEqual([tripA.pkg.id]);

    await asRana.delete(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(204);
    expect((await asRana.get('/api/v1/saved-trips/ids').expect(200)).body.packageIds).toEqual([]);
    await asRana.delete(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(204); // already gone: still fine
  });

  test('TC-ENH-08-02: visitors must log in, staff cannot save, an unknown trip is 404', async () => {
    const visitor = (await request(app).put(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(401)).body;
    expect(visitor.error).toBeTruthy();
    await asAgent.put(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(403);
    await asRana.put('/api/v1/saved-trips/999999999').expect(404);
  });

  test('TC-ENH-08-03: a customer only sees and changes their own saved trips', async () => {
    await asRana.put(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(200);
    await asRana.patch(`/api/v1/saved-trips/${tripA.pkg.id}`).send({ alerts: true }).expect(200);
    await asMona.put(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(200); // alerts stay off
    await asMona.put(`/api/v1/saved-trips/${tripB.pkg.id}`).expect(200);
    await asMona.patch(`/api/v1/saved-trips/${tripB.pkg.id}`).send({ alerts: true }).expect(200);

    const ranas = (await asRana.get('/api/v1/saved-trips').expect(200)).body.trips;
    expect(ranas.map((t) => t.packageId)).toEqual([tripA.pkg.id]);
    expect(ranas[0].alerts).toBe(true);
    const monas = (await asMona.get('/api/v1/saved-trips').expect(200)).body.trips;
    expect(monas.map((t) => [t.packageId, t.alerts])).toEqual([[tripB.pkg.id, true], [tripA.pkg.id, false]]); // newest first

    // Mona's unsave and alerts switch only touch her own rows.
    await asMona.delete(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(204);
    expect(await savedRow(rana, tripA)).not.toBeNull();
    await asMona.put(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(200);
    await asRana.patch(`/api/v1/saved-trips/${tripB.pkg.id}`).send({ alerts: true }).expect(404); // Rana never saved B
    expect((await savedRow(mona, tripB)).alerts).toBe(true);
    await asRana.patch(`/api/v1/saved-trips/${tripA.pkg.id}`).send({ alerts: 'yes' }).expect(400);
  });

  test('TC-ENH-08-04: a 20% discount sends one email with the old and new price; alerts off sends nothing', async () => {
    clock.setNow(at(MONDAY, '09:10'));
    await discount(tripA, 20);
    await idle();
    const sent = await alertsTo(rana, tripA);
    expect(sent).toHaveLength(1);
    expect(sent[0].dedupeKey).toBe(`saved-trip:${rana.id}:${tripA.pkg.id}:${MONDAY}`);
    expect(sent[0].recipient).toBe(rana.email);
    expect(sent[0].subject).toBe(`Price drop: ${tripA.pkg.title} is now $800.00 per person`);
    expect(sent[0].bodyText).toContain('The price per person dropped from $1,000.00 to $800.00.');
    expect(sent[0].bodyText).toContain(`/packages/${tripA.pkg.id}`);
    expect(sent[0].bodyText).toMatch(/Stop alerts for this trip: http\S+\/saved-trips\/alerts-off\?id=\d+&t=[A-Za-z0-9_-]{43}/);
    expect((await savedRow(rana, tripA)).lastPrice.toFixed(2)).toBe('800.00');

    // Mona saved the same trip with alerts off: no email, but her row follows the price, so turning alerts on later
    // never reports this drop as new.
    expect(await alertsTo(mona, tripA)).toHaveLength(0);
    expect((await savedRow(mona, tripA)).lastPrice.toFixed(2)).toBe('800.00');
  });

  test('TC-ENH-08-05: a second change in the same week sends nothing more; the job tells a held-back drop next week', async () => {
    clock.setNow(at(MONDAY, '09:20')); // the same week
    // A bigger discount (30%: $700) and a new date: both within the week of the first alert.
    const promo = await prisma.promotion.findFirst({ where: { packageId: tripA.pkg.id } });
    await asAdmin
      .patch(`/api/v1/promotions/${promo.id}`)
      .send({ name: 'Spring 30%', type: 'DISCOUNT', value: 30, startDate: '2041-03-01', endDate: '2041-03-31' })
      .expect(200);
    await asAdmin.post(`/api/v1/packages/${tripA.pkg.id}/departures`).send({ departureDate: '2041-07-01', returnDate: '2041-07-06', totalPlaces: 20 }).expect(201);
    await idle();
    expect(await alertsTo(rana, tripA)).toHaveLength(1);
    // The drop to $700 was held back, so its starting point stays $800.
    expect((await savedRow(rana, tripA)).lastPrice.toFixed(2)).toBe('800.00');

    // The next Monday, the daily job finds the price still lower and sends the second alert.
    const nextMonday = addDaysIso(MONDAY, 7);
    clock.setNow(at(nextMonday, '06:00'));
    const run = await customers.checkSavedTripPrices();
    expect(run.sent).toBeGreaterThanOrEqual(1);
    const sent = await alertsTo(rana, tripA);
    expect(sent).toHaveLength(2);
    expect(sent[1].dedupeKey).toBe(`saved-trip:${rana.id}:${tripA.pkg.id}:${nextMonday}`);
    expect(sent[1].bodyText).toContain('The price per person dropped from $800.00 to $700.00.');
    expect(sent[1].bodyText).toContain('Mon, Jul 1, 2041'); // the new date the week's limit held back
    expect((await savedRow(rana, tripA)).pendingDates).toEqual([]);
    // Run again the same day: nothing new.
    await customers.checkSavedTripPrices();
    expect(await alertsTo(rana, tripA)).toHaveLength(2);
    clock.setNow(at(MONDAY, '09:25')); // back to this week's morning for the sessions of the next tests
  });

  test('TC-ENH-08-06: a new departure sends one "new date" email', async () => {
    await asAdmin.post(`/api/v1/packages/${tripB.pkg.id}/departures`).send({ departureDate: '2041-08-14', returnDate: '2041-08-18', totalPlaces: 20 }).expect(201);
    await idle();
    const sent = await alertsTo(mona, tripB);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(`New date for ${tripB.pkg.title}`);
    expect(sent[0].bodyText).toContain('A new departure was added: Wed, Aug 14, 2041.');
    expect(sent[0].bodyText).not.toContain('dropped'); // the price did not change
  });

  test('TC-ENH-08-07: the "Stop alerts" link turns that alert off without logging in; a changed link is refused', async () => {
    const [email] = await alertsTo(mona, tripB);
    const { id, token } = stopLink(email);
    const visitor = request(app);
    const changed = `${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`;
    expect((await visitor.post('/api/v1/saved-trips/alerts-off').send({ id, token: changed }).expect(400)).body.error).toMatch(/not valid/);
    // Rana's own row with Mona's token: refused too.
    const ranaRow = await savedRow(rana, tripA);
    await visitor.post('/api/v1/saved-trips/alerts-off').send({ id: ranaRow.id, token }).expect(400);
    await visitor.post('/api/v1/saved-trips/alerts-off').send({ id, token: 'short' }).expect(400);
    expect((await savedRow(mona, tripB)).alerts).toBe(true);

    const r = (await visitor.post('/api/v1/saved-trips/alerts-off').send({ id, token }).expect(200)).body;
    expect(r).toMatchObject({ title: tripB.pkg.title, message: `Alerts are off for ${tripB.pkg.title}. The trip stays in your saved trips.` });
    expect(await savedRow(mona, tripB)).toMatchObject({ alerts: false });

    // Two weeks later (a new week, so the weekly limit is not what stops it), a discount on trip B: nothing for Mona.
    clock.setNow(at(addDaysIso(MONDAY, 14), '09:00'));
    const promo = await prisma.promotion.create({
      data: { packageId: tripB.pkg.id, name: 'Petra deal', type: 'DISCOUNT', value: 10, startDate: at('2041-03-01', '00:00'), endDate: at('2041-03-31', '00:00') },
    });
    emit(Events.CATALOG_CHANGED, { actor: null, entity: 'promotion', entityId: promo.id, action: 'created', packageId: tripB.pkg.id });
    await idle();
    expect(await alertsTo(mona, tripB)).toHaveLength(1);
    expect((await savedRow(mona, tripB)).lastPrice.toFixed(2)).toBe('450.00'); // followed silently
    clock.setNow(at(MONDAY, '09:30'));
  });

  test('TC-ENH-08-08: a trip taken off the site drops out of Saved trips with a short note, and sends nothing', async () => {
    await asMona.patch(`/api/v1/saved-trips/${tripB.pkg.id}`).send({ alerts: true }).expect(200);
    await asAdmin.post(`/api/v1/packages/${tripB.pkg.id}/archive`).expect(200);
    await idle();
    const { trips, gone } = (await asMona.get('/api/v1/saved-trips').expect(200)).body;
    expect(trips.map((t) => t.packageId)).toEqual([tripA.pkg.id]);
    expect(gone).toEqual([{ packageId: tripB.pkg.id, title: tripB.pkg.title }]);
    expect((await asMona.get('/api/v1/saved-trips/ids').expect(200)).body.packageIds).toEqual([tripA.pkg.id]); // the menu count
    await asMona.put(`/api/v1/saved-trips/${tripB.pkg.id}`).expect(404); // can't be saved again while archived

    // A new date on the archived trip (staff can still edit it) alerts no one.
    await prisma.departure.create({ data: { packageId: tripB.pkg.id, departureDate: at('2041-09-01'), returnDate: at('2041-09-05'), totalPlaces: 10 } });
    expect(await customers.checkSavedTripPrices()).toMatchObject({ sent: 0 });
    expect(await alertsTo(mona, tripB)).toHaveLength(1);

    // "Remove" on the note.
    await asMona.delete(`/api/v1/saved-trips/${tripB.pkg.id}`).expect(204);
    expect((await asMona.get('/api/v1/saved-trips').expect(200)).body.gone).toEqual([]);
  });

  test('TC-ENH-08-09: closing the account (ENH-19) removes the saved trips', async () => {
    const sami = await f.customer({ fullName: 'Sami Aoun' });
    const asSami = await f.loggedIn(app, sami);
    await asSami.put(`/api/v1/saved-trips/${tripA.pkg.id}`).expect(200);
    expect(await prisma.savedPackage.count({ where: { customerId: sami.id } })).toBe(1);
    await asSami.delete('/api/v1/profile').send({ password: f.PW }).expect(204);
    expect(await prisma.savedPackage.count({ where: { customerId: sami.id } })).toBe(0);
  });

  test('TC-ENH-08-10: a departure series sends one email listing every new date', async () => {
    const tripC = await f.trip({ name: 'Wadi Rum', price: 700, departures: [['2041-05-20', '2041-05-24']] });
    await asRana.put(`/api/v1/saved-trips/${tripC.pkg.id}`).expect(200);
    await asRana.patch(`/api/v1/saved-trips/${tripC.pkg.id}`).send({ alerts: true }).expect(200);
    await asAdmin.post(`/api/v1/packages/${tripC.pkg.id}/series`).send({ first: '2041-09-02', repeat: 'weekly', interval: 1, totalPlaces: 10, count: 3 }).expect(200);
    await idle();
    const sent = await alertsTo(rana, tripC);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(`New dates for ${tripC.pkg.title}`);
    expect(sent[0].bodyText).toContain('New departures were added: Mon, Sep 2, 2041; Mon, Sep 9, 2041; Mon, Sep 16, 2041.');
  });

  test('TC-ENH-08-11: one customer\x27s alert that can\x27t be queued never stops the others; its new date goes at the next check', async () => {
    const notifications = require('../../m08-notification/service');
    const tripD = await f.trip({ name: 'Byblos', price: 400, departures: [['2041-05-10', '2041-05-12']] });
    for (const as of [asRana, asMona]) {
      await as.put(`/api/v1/saved-trips/${tripD.pkg.id}`).expect(200);
      await as.patch(`/api/v1/saved-trips/${tripD.pkg.id}`).send({ alerts: true }).expect(200);
    }
    const first = (await prisma.savedPackage.findMany({ where: { packageId: tripD.pkg.id }, orderBy: { id: 'asc' } }))[0];
    const spy = jest.spyOn(notifications, 'savedTripAlert').mockRejectedValueOnce(new Error('database unavailable'));
    try {
      await asAdmin.post(`/api/v1/packages/${tripD.pkg.id}/departures`).send({ departureDate: '2041-10-05', returnDate: '2041-10-08', totalPlaces: 20 }).expect(201);
      await idle();
    } finally {
      spy.mockRestore();
    }
    const failed = first.customerId === rana.id ? rana : mona;
    const other = failed === rana ? mona : rana;
    expect(await alertsTo(other, tripD)).toHaveLength(1); // the loop went on
    expect(await alertsTo(failed, tripD)).toHaveLength(0);
    expect((await savedRow(failed, tripD)).pendingDates).toEqual(['2041-10-05']);

    await customers.checkSavedTripPrices(); // the daily job (or the next catalog change)
    const sent = await alertsTo(failed, tripD);
    expect(sent).toHaveLength(1);
    expect(sent[0].bodyText).toContain('A new departure was added: Sat, Oct 5, 2041.');
    expect((await savedRow(failed, tripD)).pendingDates).toEqual([]);
    expect(await alertsTo(other, tripD)).toHaveLength(1); // nothing twice
  });

  test('TC-ENH-08-12: turning alerts off or unsaving stops the alert emails not sent yet (held by the daily email limit)', async () => {
    const tripE = await f.trip({ name: 'Baalbek', price: 300, departures: [['2041-05-15', '2041-05-16']] });
    await asRana.put(`/api/v1/saved-trips/${tripE.pkg.id}`).expect(200);
    await asRana.patch(`/api/v1/saved-trips/${tripE.pkg.id}`).send({ alerts: true }).expect(200);
    const waiting = (week) =>
      prisma.emailMessage.create({
        data: { recipient: rana.email, subject: 'New date', bodyHtml: '<p>New date</p>', status: 'WAITING', customerId: rana.id, nextTryAt: at('2041-03-05'), retryUntil: at('2041-03-06'), dedupeKey: `saved-trip:${rana.id}:${tripE.pkg.id}:${week}` },
      });
    const held = await waiting(MONDAY);
    const otherTrip = await prisma.emailMessage.create({
      data: { recipient: rana.email, subject: 'Other', bodyHtml: '<p>x</p>', status: 'WAITING', dedupeKey: `saved-trip:${rana.id}:${tripA.pkg.id}9:${MONDAY}` },
    });
    await asRana.patch(`/api/v1/saved-trips/${tripE.pkg.id}`).send({ alerts: false }).expect(200);
    expect(await prisma.emailMessage.findUnique({ where: { id: held.id } })).toMatchObject({ status: 'FAILED', lastError: 'Not sent: the customer turned the alerts for this trip off.' });
    expect((await prisma.emailMessage.findUnique({ where: { id: otherTrip.id } })).status).toBe('WAITING'); // another trip's
    // An administrator can't send it again from the outbox either.
    expect((await asAdmin.post(`/api/v1/admin/emails/${held.id}/resend`).expect(409)).body.error).toMatch(/turned the trip's alerts off/);

    const later = await waiting(addDaysIso(MONDAY, 7));
    await asRana.delete(`/api/v1/saved-trips/${tripE.pkg.id}`).expect(204);
    expect((await prisma.emailMessage.findUnique({ where: { id: later.id } })).status).toBe('FAILED');
    await prisma.emailMessage.delete({ where: { id: otherTrip.id } });
  });

  test('TC-ENH-08-13: a discounted trip\x27s "From" price keeps its crossed-out price (package page and Saved trips)', async () => {
    const { fromPrice } = (await request(app).get(`/api/v1/packages/${tripA.pkg.id}`).expect(200)).body.package ?? (await request(app).get(`/api/v1/packages/${tripA.pkg.id}`).expect(200)).body;
    expect(fromPrice).toMatchObject({ discountPercent: 30 });
    expect(Number(fromPrice.oldPrice)).toBe(1000);
    expect(Number(fromPrice.pricePerPerson)).toBe(700);
    const trip = (await asRana.get('/api/v1/saved-trips').expect(200)).body.trips.find((t) => t.packageId === tripA.pkg.id);
    expect(Number(trip.fromPrice.oldPrice)).toBe(1000);
    expect(Number(trip.nextDeparture.oldPrice)).toBe(1000);
  });

  test('weeks start on Monday at the agency', () => {
    expect(weekOf('2041-03-04')).toBe('2041-03-04'); // Monday
    expect(weekOf('2041-03-06')).toBe('2041-03-04');
    expect(weekOf('2041-03-10')).toBe('2041-03-04'); // Sunday
    expect(weekOf('2041-03-11')).toBe('2041-03-11');
  });
});

function addDaysIso(iso, n) {
  return new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
}
