// ENH-03 (KAN-108): rooms on the booking, the single supplement and the rooming list for the hotel.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const gateway = require('../../../adapters/paymentGateway');
const { defaultRooms, roomProblem } = require('@bb/shared');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m04rooms');
// A fixed day before every 2027 departure of this file, so the tests do not depend on today's date.
const BASE = new Date('2027-03-01T09:00:00Z');

// The departure of f.trip() is 2027-06-12.
const traveler = (fullName, dateOfBirth = '1988-04-02') => ({
  fullName,
  dateOfBirth,
  passportNo: 'LR 1048372',
  passportExpiry: '2030-01-01',
});
const adults = (n) => Array.from({ length: n }, (_, i) => traveler(`Adult ${i + 1}`));

let trip;
let noSingles;
let rana;
let asRana;
let asAgent;
beforeAll(async () => {
  clock.setNow(BASE);
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 30 });
  await prisma.package.update({ where: { id: trip.pkg.id }, data: { singleSupplement: 180 } });
  noSingles = await f.trip({ price: 650, places: 30, name: 'Antalya' });
  rana = await f.customer();
  asRana = await f.loggedIn(app, rana);
  asAgent = await f.loggedIn(app, await f.staff('AGENT'));
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  clock.reset();
  await f.cleanup();
  await prisma.$disconnect();
});

const book = (departure, travelers, rooms) =>
  asRana.post('/api/v1/bookings').send({ departureId: departure.id, travelers, ...(rooms && { rooms }) });

describe('ENH-03 single supplement', () => {
  test('TC-ENH-03-01: one traveler on a $650 package with a $180 supplement pays $830', async () => {
    const r = (await book(trip.departure, adults(1)).expect(201)).body.booking;
    expect(r.totalPrice).toBe('830.00');
    expect(r.priceLines).toEqual([
      { category: 'ADULT', label: 'Adult', unitPrice: '650.00', count: 1, amount: '650.00' },
      {
        category: 'SINGLE_SUPPLEMENT',
        label: 'Single room supplement',
        unitPrice: '180.00',
        count: 1,
        amount: '180.00',
      },
    ]);
  });

  test('TC-ENH-03-02: 3 travelers in 1 double and 1 single pay 3 x $650 + $180 = $2,130, also in Stripe', async () => {
    const rooms = [
      { type: 'DOUBLE', travelers: [0, 1] },
      { type: 'SINGLE', travelers: [2] },
    ];
    const r = (await book(trip.departure, adults(3), rooms).expect(201)).body.booking;
    expect(r.totalPrice).toBe('2130.00');
    const b = (await asRana.get(`/api/v1/bookings/${r.reference}`).expect(200)).body.booking;
    expect(b.travelers.map((t) => [t.roomNo, t.roomType])).toEqual([
      [1, 'DOUBLE'],
      [1, 'DOUBLE'],
      [2, 'SINGLE'],
    ]);
    const create = jest
      .spyOn(gateway, 'createCheckout')
      .mockResolvedValue({ id: 'cs_test_room', url: 'https://checkout.stripe.com/c/pay/cs_test_room' });
    await asRana.post('/api/v1/payments/checkout').send({ reference: r.reference }).expect(200);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 213000,
        lines: [
          { name: 'Adult', unitAmountCents: 65000, quantity: 3 },
          { name: 'Single room supplement', unitAmountCents: 18000, quantity: 1 },
        ],
      }),
    );
  });

  test('a package without a supplement offers no single rooms: one traveler pays $650, as before', async () => {
    const r = (await book(noSingles.departure, adults(1)).expect(201)).body.booking;
    expect(r.totalPrice).toBe('650.00');
    const refused = await book(noSingles.departure, adults(1), [{ type: 'SINGLE', travelers: [0] }]).expect(400);
    expect(refused.body.details.rooms).toEqual([
      'Single rooms are not offered on this trip. Choose a double or twin room.',
    ]);
  });
});

describe('ENH-03 the rooms step is checked by the server', () => {
  test('TC-ENH-03-03: a traveler without a room, or 3 adults in a double, is refused with a clear message', async () => {
    const missing = await book(trip.departure, adults(2), [{ type: 'SINGLE', travelers: [0] }]).expect(400);
    expect(missing.body.details.rooms).toEqual(['Choose a room for Adult 2. Every traveler needs a room.']);
    const full = await book(trip.departure, adults(3), [{ type: 'DOUBLE', travelers: [0, 1, 2] }]).expect(400);
    expect(full.body.details.rooms).toEqual([
      'Room 1 is a double room, which sleeps 2. Move a traveler to another room.',
    ]);
  });

  test('infants need no bed: 2 adults and a baby fit in one double', async () => {
    const family = [traveler('Rana Khoury'), traveler('Sami Khoury'), traveler('Jad Khoury', '2026-01-15')];
    const r = (await book(trip.departure, family, [{ type: 'DOUBLE', travelers: [0, 1, 2] }]).expect(201)).body.booking;
    expect(r.totalPrice).toBe('1950.00');
  });

  test('the shared rules: defaults, a room with only an infant, a twin with one traveler', () => {
    const dep = '2027-06-12';
    const three = [{ dateOfBirth: '1990-01-01' }, { dateOfBirth: '1990-01-01' }, { dateOfBirth: '1990-01-01' }];
    expect(defaultRooms(three, dep, true)).toEqual([
      { type: 'DOUBLE', travelers: [0, 1] },
      { type: 'SINGLE', travelers: [2] },
    ]);
    expect(defaultRooms(three, dep, false)).toEqual([
      { type: 'DOUBLE', travelers: [0, 1] },
      { type: 'DOUBLE', travelers: [2] },
    ]);
    const withBaby = [
      { fullName: 'A', dateOfBirth: '1990-01-01' },
      { fullName: 'B', dateOfBirth: '2026-01-15' },
    ];
    expect(
      roomProblem(
        [
          { type: 'SINGLE', travelers: [0] },
          { type: 'DOUBLE', travelers: [1] },
        ],
        withBaby,
        dep,
        true,
      ),
    ).toBe('Room 2 has only an infant. Infants share a room with an adult or a child.');
    expect(roomProblem([{ type: 'TWIN', travelers: [0] }], withBaby.slice(0, 1), dep, true)).toBe(
      'Room 1 has one traveler. Choose a single room for one traveler, or put 2 travelers in it.',
    );
  });
});

describe('ENH-03 rooming list', () => {
  test('TC-ENH-03-04: every confirmed traveler once, grouped by room, none from cancelled bookings; CSV for the hotel', async () => {
    const dep = (await f.trip({ price: 650, places: 30, name: 'Rome' })).departure;
    await prisma.package.update({ where: { id: dep.packageId }, data: { singleSupplement: 180 } });
    const make = async (travelers, rooms) => (await book(dep, travelers, rooms).expect(201)).body.booking.reference;
    const confirmedRef = await make(
      [traveler('Rana Khoury'), traveler('Sami Khoury'), traveler('Mona Haddad')],
      [
        { type: 'TWIN', travelers: [0, 1] },
        { type: 'SINGLE', travelers: [2] },
      ],
    );
    const cancelledRef = await make([traveler('Ghost Traveler')]);
    const pendingRef = await make([traveler('Not Paid Yet')]);
    await prisma.booking.update({
      where: { reference: confirmedRef },
      data: { status: 'CONFIRMED', confirmedAt: clock.now() },
    });
    await prisma.booking.update({ where: { reference: cancelledRef }, data: { status: 'CANCELLED' } });

    const list = (await asAgent.get(`/api/v1/departures/${dep.id}/rooming-list`).expect(200)).body;
    expect(list.rooms).toEqual([
      expect.objectContaining({
        reference: confirmedRef,
        roomNo: 1,
        roomType: 'TWIN',
        roomLabel: 'Twin room',
        travelers: [
          expect.objectContaining({ fullName: 'Rana Khoury' }),
          expect.objectContaining({ fullName: 'Sami Khoury' }),
        ],
      }),
      expect.objectContaining({
        reference: confirmedRef,
        roomNo: 2,
        roomType: 'SINGLE',
        travelers: [expect.objectContaining({ fullName: 'Mona Haddad', ageGroup: 'ADULT' })],
      }),
    ]);
    expect(list.totals).toEqual({ travelers: 3, double: 0, twin: 1, single: 1 });
    const names = JSON.stringify(list);
    expect(names).not.toContain('Ghost Traveler');
    expect(names).not.toContain('Not Paid Yet');
    expect(pendingRef).toBeTruthy();

    const csv = await asAgent.get(`/api/v1/departures/${dep.id}/rooming-list?format=csv`).expect(200);
    expect(csv.headers['content-type']).toMatch(/text\/csv/);
    expect(csv.text.split('\r\n').slice(0, 4)).toEqual([
      '﻿Booking,Customer,Room,Room type,Traveler,Date of birth,Age group',
      `${confirmedRef},Rana Test,1,Twin room,Rana Khoury,1988-04-02,Adult`,
      `${confirmedRef},Rana Test,1,Twin room,Sami Khoury,1988-04-02,Adult`,
      `${confirmedRef},Rana Test,2,Single room,Mona Haddad,1988-04-02,Adult`,
    ]);
  });

  test('customers cannot open the rooming list', async () => {
    await asRana.get(`/api/v1/departures/${trip.departure.id}/rooming-list`).expect(403);
  });
});
