// FR-SRC-02: sort search results by price (the effective BR-01 price), departure date or popularity
// (confirmed bookings of the package in the last 90 days).
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m03sort');
const ago = (days) => new Date(Date.parse('2027-03-01T09:00:00Z') - days * 86_400_000);

let trips;
beforeAll(async () => {
  await f.cleanup();
  clock.setNow('2027-03-01T09:00:00Z');
  trips = {
    istanbul: await f.trip({ name: 'Istanbul', price: 650, departures: [['2027-06-12', '2027-06-16']] }),
    dubai: await f.trip({ name: 'Dubai', price: 700, departures: [['2027-04-15', '2027-04-19']] }),
    antalya: await f.trip({ name: 'Antalya', price: 890, departures: [['2027-07-03', '2027-07-08']] }),
    paris: await f.trip({ name: 'Paris', price: 1450, departures: [['2027-09-10', '2027-09-15']] }),
  };
  const rana = await f.customer();
  // Popularity: Istanbul 3, Antalya 2, Paris 0 recent (3 from 120 days ago), Dubai 0. Pending ones never count.
  const confirmed = async (trip, n, daysAgo, status = 'CONFIRMED') => {
    for (let i = 0; i < n; i += 1) {
      const b = await f.booking({ departure: trip.departure, customerId: rana.id, status, holdUntil: new Date('2027-01-01T00:00:00Z') });
      await prisma.booking.update({ where: { id: b.id }, data: { confirmedAt: ago(daysAgo) } });
    }
  };
  await confirmed(trips.istanbul, 2, 10);
  await confirmed(trips.istanbul, 1, 30, 'COMPLETED');
  await confirmed(trips.antalya, 2, 45);
  await confirmed(trips.paris, 3, 120);
  await f.booking({ departure: trips.dubai.departure, customerId: rana.id, holdUntil: new Date('2027-03-02T00:00:00Z') });
});
afterAll(async () => {
  clock.reset();
  await f.cleanup();
  await prisma.$disconnect();
});

const order = async (sort) => {
  const res = await request(app).get(`/api/v1/search?destination=(m03sort)${sort ? `&sort=${sort}` : ''}`).expect(200);
  return res.body.results.map((r) => r.destination.split(' ')[0]);
};

describe('FR-SRC-02 sorting', () => {
  test('TC-SRC-02-01: lowest price first, highest first, and by date (the default)', async () => {
    expect(await order('price_asc')).toEqual(['Istanbul', 'Dubai', 'Antalya', 'Paris']);
    expect(await order('price_desc')).toEqual(['Paris', 'Antalya', 'Dubai', 'Istanbul']);
    expect(await order('date')).toEqual(['Dubai', 'Istanbul', 'Antalya', 'Paris']);
    expect(await order('')).toEqual(['Dubai', 'Istanbul', 'Antalya', 'Paris']);
  });

  test('TC-SRC-02-02: popularity counts confirmed and completed bookings of the last 90 days only', async () => {
    expect(await order('popularity')).toEqual(['Istanbul', 'Antalya', 'Dubai', 'Paris']);
    const res = await request(app).get('/api/v1/search?destination=(m03sort)&sort=popularity').expect(200);
    expect(res.body.results.map((r) => r.popularity)).toEqual([3, 2, 0, 0]);
  });

  test('an unknown sort is refused (never reaches SQL)', async () => {
    const res = await request(app).get('/api/v1/search?sort=price;DROP%20TABLE').expect(400);
    expect(res.body.details.sort).toEqual(['Sort by date, price or popularity.']);
  });
});
