// BRN-01 (KAN-95) every booking records its branch; staff see their branch's bookings and the online bookings of
// their branch's customers. BRN-02 (KAN-96) payments and refunds follow the same rule.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m04brn');

const traveler = (fullName) => ({
  fullName,
  dateOfBirth: '1990-05-01',
  passportNo: 'LR1048372',
  passportExpiry: '2030-01-01',
});
const HELD = new Date('2027-03-02T09:00:00Z');

let trip;
let tripoli;
let hamra;
let omar; // Tripoli agent
let nour; // Hamra agent
let hicham; // super admin
let karim; // a Tripoli customer
let lina; // a Hamra customer
beforeAll(async () => {
  await f.cleanup();
  tripoli = await f.branch(`Tripoli ${f.label}`);
  hamra = await f.branch(`Hamra ${f.label}`);
  omar = await f.staff('AGENT', { fullName: 'Omar Itani', branchId: tripoli.id });
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh', branchId: hamra.id });
  hicham = await f.staff('SUPER_ADMIN', { fullName: 'Hicham Baydoun' });
  karim = await f.customer({ fullName: 'Karim Haddad', branchId: tripoli.id });
  lina = await f.customer({ fullName: 'Lina Haddad', branchId: hamra.id });
  trip = await f.trip({ price: 890, places: 40, departures: [['2027-07-03', '2027-07-08']] });
});
beforeEach(() => clock.setNow('2027-03-01T09:00:00Z'));
afterEach(() => clock.reset());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

const book = (as, body = {}) =>
  as
    .post('/api/v1/bookings')
    .send({ customerId: karim.id, departureId: trip.departure.id, travelers: [traveler('Karim Haddad')], ...body });

describe('BRN-01 the branch on every booking', () => {
  test("an agent's booking is saved with the agent's branch, even if the request sends another one", async () => {
    const asOmar = await f.loggedIn(app, omar);
    const res = await book(asOmar, { branchId: hamra.id }).expect(201);
    const row = await prisma.booking.findUnique({ where: { reference: res.body.booking.reference } });
    expect(row.branchId).toBe(tripoli.id);
    const page = await asOmar.get(`/api/v1/bookings/${row.reference}`).expect(200);
    expect(page.body.booking.branch).toEqual({ id: tripoli.id, name: tripoli.name });
  });

  test('an online booking has no branch; a super admin must choose an open branch', async () => {
    const asKarim = await f.loggedIn(app, karim);
    const online = await asKarim
      .post('/api/v1/bookings')
      .send({ departureId: trip.departure.id, travelers: [traveler('Karim Haddad')] })
      .expect(201);
    expect(
      (await prisma.booking.findUnique({ where: { reference: online.body.booking.reference } })).branchId,
    ).toBeNull();

    const asHicham = await f.loggedIn(app, hicham);
    expect((await book(asHicham).expect(400)).body.details.branchId).toEqual([
      'Choose the branch this booking is for.',
    ]);
    const res = await book(asHicham, { branchId: hamra.id }).expect(201);
    expect((await prisma.booking.findUnique({ where: { reference: res.body.booking.reference } })).branchId).toBe(
      hamra.id,
    );
  });

  test("Hamra staff see Hamra's bookings and their own customers' online bookings; nothing else, even by reference", async () => {
    const at = async (customerId, branchId) => {
      const b = await f.booking({ departure: trip.departure, customerId, holdUntil: HELD });
      return branchId ? prisma.booking.update({ where: { id: b.id }, data: { branchId } }) : b;
    };
    const tri = await at(karim.id, tripoli.id); // made in Tripoli
    const ham = await at(karim.id, hamra.id); // a Tripoli customer who walked into Hamra
    const karimOnline = await at(karim.id, null); // online, Tripoli's customer
    const linaOnline = await at(lina.id, null); // online, Hamra's customer
    const asNour = await f.loggedIn(app, nour);
    const refsOf = async (as, query) => (await as.get(`/api/v1/bookings?${query}`).expect(200)).body.bookings.map((b) => b.reference);

    const karims = await refsOf(asNour, `customerId=${karim.id}`);
    expect(karims).toContain(ham.reference);
    expect(karims).not.toContain(tri.reference);
    expect(karims).not.toContain(karimOnline.reference);
    expect(await refsOf(asNour, `customerId=${lina.id}`)).toContain(linaOnline.reference);
    expect(await refsOf(asNour, `customerId=${karim.id}&branchId=${tripoli.id}`)).not.toContain(tri.reference); // the filter can't widen it

    await asNour.get(`/api/v1/bookings/${ham.reference}`).expect(200);
    await asNour.get(`/api/v1/bookings/${linaOnline.reference}`).expect(200);
    await asNour.get(`/api/v1/bookings/${tri.reference}`).expect(404);
    await asNour.get(`/api/v1/bookings/${karimOnline.reference}`).expect(404);
    await asNour.get(`/api/v1/documents/invoice/${karimOnline.reference}`).expect(404);

    // Tripoli sees its own and its customer's online booking, not the one made in Hamra.
    const asOmar = await f.loggedIn(app, omar);
    const omars = await refsOf(asOmar, `customerId=${karim.id}`);
    expect(omars).toEqual(expect.arrayContaining([tri.reference, karimOnline.reference]));
    expect(omars).not.toContain(ham.reference);
  });

  test("an online booking of a customer with no branch is head office's only", async () => {
    const walkIn = await f.customer({ fullName: 'Head Office Customer', branchId: null });
    const b = await f.booking({ departure: trip.departure, customerId: walkIn.id, holdUntil: HELD });
    await (await f.loggedIn(app, nour)).get(`/api/v1/bookings/${b.reference}`).expect(404);
    await (await f.loggedIn(app, omar)).get(`/api/v1/bookings/${b.reference}`).expect(404);
    await (await f.loggedIn(app, hicham)).get(`/api/v1/bookings/${b.reference}`).expect(200);
  });

  test("an agent books only for their branch's customers; head office for anyone", async () => {
    const asNour = await f.loggedIn(app, nour);
    await book(asNour).expect(404); // Karim is Tripoli's
    await book(asNour, { customerId: lina.id, travelers: [traveler('Lina Haddad')] }).expect(201);
    await book(await f.loggedIn(app, hicham), { branchId: hamra.id }).expect(201);
  });

  test("another branch's booking can't be changed or cancelled by branch staff; head office can", async () => {
    const tri = await f.booking({ departure: trip.departure, customerId: karim.id, holdUntil: HELD });
    await prisma.booking.update({ where: { id: tri.id }, data: { branchId: tripoli.id } });
    const asNour = await f.loggedIn(app, nour);
    await asNour.post(`/api/v1/bookings/${tri.reference}/cancel`).send({ reason: 'Wrong branch' }).expect(404); // she can't see it
    const res = await asNour
      .post('/api/v1/payments/office')
      .send({ reference: tri.reference, amount: '890', method: 'CASH', paidOn: '2027-03-01', receiptNo: 'R-X' })
      .expect(403);
    expect(res.body.error).toBe(`This booking belongs to ${tripoli.name}. Ask that branch or head office to change it.`);
    await (
      await f.loggedIn(app, hicham)
    )
      .post(`/api/v1/bookings/${tri.reference}/cancel`)
      .send({ reason: 'Head office decision' })
      .expect(200);
  });

  test('a super admin sees every booking and can filter by branch or online', async () => {
    const asHicham = await f.loggedIn(app, hicham);
    const all = (await asHicham.get(`/api/v1/bookings?customerId=${karim.id}`).expect(200)).body.bookings;
    expect(new Set(all.map((b) => b.branch?.id ?? null))).toEqual(new Set([tripoli.id, hamra.id, null]));
    const onlyTripoli = (
      await asHicham.get(`/api/v1/bookings?customerId=${karim.id}&branchId=${tripoli.id}`).expect(200)
    ).body.bookings;
    expect(onlyTripoli.every((b) => b.branch?.id === tripoli.id)).toBe(true);
    const onlyOnline = (await asHicham.get(`/api/v1/bookings?customerId=${karim.id}&branchId=online`).expect(200)).body
      .bookings;
    expect(onlyOnline.length).toBeGreaterThan(0);
    expect(onlyOnline.every((b) => b.branch === null)).toBe(true);
  });
});

describe('BRN-02 payments and refunds by branch', () => {
  async function cashRefund(branchId) {
    const b = await f.booking({
      departure: trip.departure,
      customerId: karim.id,
      status: 'CANCELLED',
      total: 890,
      holdUntil: HELD,
    });
    await prisma.booking.update({ where: { id: b.id }, data: { branchId } });
    await prisma.payment.create({
      data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: 890, receiptNo: 'R-B' },
    });
    const refund = await prisma.payment.create({
      data: { bookingId: b.id, type: 'REFUND', method: 'CASH', amount: 801, refundStatus: 'PENDING', reason: 'Test' },
    });
    return { booking: b, refund };
  }

  test("a Tripoli agent's refund list has Tripoli's and its customers' online refunds only; a Hamra agent can't pay back a Tripoli refund", async () => {
    const tri = await cashRefund(tripoli.id);
    const ham = await cashRefund(hamra.id);
    const onl = await cashRefund(null);
    const asOmar = await f.loggedIn(app, omar);
    const ids = (await asOmar.get('/api/v1/payments/refunds?status=PENDING').expect(200)).body.refunds.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining([tri.refund.id, onl.refund.id]));
    expect(ids).not.toContain(ham.refund.id);

    const asNour = await f.loggedIn(app, nour);
    const nours = (await asNour.get('/api/v1/payments/refunds?status=PENDING').expect(200)).body.refunds.map((r) => r.id);
    expect(nours).toContain(ham.refund.id);
    expect(nours).not.toContain(onl.refund.id); // Karim's online booking is Tripoli's
    await asNour
      .post(`/api/v1/payments/refunds/${tri.refund.id}/complete`)
      .send({ paidOn: '2027-03-01', receiptNo: 'RF-1' })
      .expect(403);
    await asOmar
      .post(`/api/v1/payments/refunds/${tri.refund.id}/complete`)
      .send({ paidOn: '2027-03-01', receiptNo: 'RF-1' })
      .expect(200);

    const asHicham = await f.loggedIn(app, hicham);
    const filtered = (await asHicham.get(`/api/v1/payments/refunds?status=PENDING&branchId=${hamra.id}`).expect(200))
      .body.refunds;
    expect(filtered.map((r) => r.id)).toContain(ham.refund.id);
    expect(filtered.every((r) => r.booking.branchId === hamra.id)).toBe(true);
  });
});
