// BRN-01 (KAN-95) every booking records its branch, staff see their branch and online bookings.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m04brn');

const traveler = (fullName) => ({ fullName, dateOfBirth: '1990-05-01', passportNo: 'LR1048372', passportExpiry: '2030-01-01' });
const HELD = new Date('2027-03-02T09:00:00Z');

let trip;
let tripoli;
let hamra;
let omar; // Tripoli agent
let nour; // Hamra agent
let hicham; // super admin
let karim;
beforeAll(async () => {
  await f.cleanup();
  tripoli = await f.branch(`Tripoli ${f.label}`);
  hamra = await f.branch(`Hamra ${f.label}`);
  omar = await f.staff('AGENT', { fullName: 'Omar Itani', branchId: tripoli.id });
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh', branchId: hamra.id });
  hicham = await f.staff('SUPER_ADMIN', { fullName: 'Hicham Baydoun' });
  karim = await f.customer({ fullName: 'Karim Haddad' });
  trip = await f.trip({ price: 890, places: 40, departures: [['2027-07-03', '2027-07-08']] });
});
beforeEach(() => clock.setNow('2027-03-01T09:00:00Z'));
afterEach(() => clock.reset());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

const book = (as, body = {}) => as.post('/api/v1/bookings').send({ customerId: karim.id, departureId: trip.departure.id, travelers: [traveler('Karim Haddad')], ...body });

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
    const online = await asKarim.post('/api/v1/bookings').send({ departureId: trip.departure.id, travelers: [traveler('Karim Haddad')] }).expect(201);
    expect((await prisma.booking.findUnique({ where: { reference: online.body.booking.reference } })).branchId).toBeNull();

    const asHicham = await f.loggedIn(app, hicham);
    expect((await book(asHicham).expect(400)).body.details.branchId).toEqual(['Choose the branch this booking is for.']);
    const res = await book(asHicham, { branchId: hamra.id }).expect(201);
    expect((await prisma.booking.findUnique({ where: { reference: res.body.booking.reference } })).branchId).toBe(hamra.id);
  });

  test('Hamra staff see Hamra and online bookings, not Tripoli ones, but can open any booking by reference', async () => {
    const tri = await f.booking({ departure: trip.departure, customerId: karim.id, holdUntil: HELD });
    await prisma.booking.update({ where: { id: tri.id }, data: { branchId: tripoli.id } });
    const onl = await f.booking({ departure: trip.departure, customerId: karim.id, holdUntil: HELD });
    const asNour = await f.loggedIn(app, nour);
    const refs = (await asNour.get(`/api/v1/bookings?customerId=${karim.id}`).expect(200)).body.bookings.map((b) => b.reference);
    expect(refs).toContain(onl.reference);
    expect(refs).not.toContain(tri.reference);
    expect((await asNour.get(`/api/v1/bookings?customerId=${karim.id}&branchId=${tripoli.id}`).expect(200)).body.bookings.map((b) => b.reference)).not.toContain(tri.reference); // the filter can't widen their view
    await asNour.get(`/api/v1/bookings/${tri.reference}`).expect(200);
  });

  test("another branch's booking can't be changed or cancelled by branch staff (403); head office can", async () => {
    const tri = await f.booking({ departure: trip.departure, customerId: karim.id, holdUntil: HELD });
    await prisma.booking.update({ where: { id: tri.id }, data: { branchId: tripoli.id } });
    const asNour = await f.loggedIn(app, nour);
    const res = await asNour.post(`/api/v1/bookings/${tri.reference}/cancel`).send({ reason: 'Wrong branch' }).expect(403);
    expect(res.body.error).toBe(`This booking belongs to ${tripoli.name}. Ask that branch or head office to change it.`);
    await (await f.loggedIn(app, hicham)).post(`/api/v1/bookings/${tri.reference}/cancel`).send({ reason: 'Head office decision' }).expect(200);
  });

  test('a super admin sees every booking and can filter by branch or online', async () => {
    const asHicham = await f.loggedIn(app, hicham);
    const all = (await asHicham.get(`/api/v1/bookings?customerId=${karim.id}`).expect(200)).body.bookings;
    expect(new Set(all.map((b) => b.branch?.id ?? null))).toEqual(new Set([tripoli.id, hamra.id, null]));
    const onlyTripoli = (await asHicham.get(`/api/v1/bookings?customerId=${karim.id}&branchId=${tripoli.id}`).expect(200)).body.bookings;
    expect(onlyTripoli.every((b) => b.branch?.id === tripoli.id)).toBe(true);
    const onlyOnline = (await asHicham.get(`/api/v1/bookings?customerId=${karim.id}&branchId=online`).expect(200)).body.bookings;
    expect(onlyOnline.length).toBeGreaterThan(0);
    expect(onlyOnline.every((b) => b.branch === null)).toBe(true);
  });
});

