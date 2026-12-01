// BRN-03 (KAN-97): what each traveler costs the agency on a departure. Staff only; never in public answers.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');
const catalog = require('../service');

const app = createApp();
const f = fixtures('m02cost');

let asAdmin;
let t;
beforeAll(async () => {
  await f.cleanup();
  asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  t = await f.trip({ name: 'Istanbul', price: 650, departures: [['2027-06-12', '2027-06-16'], ['2027-09-18', '2027-09-22']] });
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('BRN-03 trip cost per traveler', () => {
  test('an admin enters $480 on the Jun. 12 departure; the admin view shows it, the other one has no cost yet', async () => {
    const res = await asAdmin.patch(`/api/v1/departures/${t.departures[0].id}`).send({ costPerPerson: '480' }).expect(200);
    expect(res.body.departure.costPerPerson).toBe('480.00');
    const pkg = await asAdmin.get(`/api/v1/admin/packages/${t.pkg.id}`).expect(200);
    expect(pkg.body.package.departures.map((d) => d.costPerPerson)).toEqual(['480.00', null]);
    const costs = await catalog.getDepartureCosts(t.departures.map((d) => d.id));
    expect([costs.get(t.departures[0].id), costs.get(t.departures[1].id)]).toEqual(['480.00', null]);
  });

  test('a new departure can carry a cost; 0 is allowed, a negative or text cost is refused; empty clears it', async () => {
    const created = await asAdmin.post(`/api/v1/packages/${t.pkg.id}/departures`).send({ departureDate: '2027-10-01', returnDate: '2027-10-05', totalPlaces: 20, costPerPerson: '0' }).expect(201);
    expect(created.body.departure.costPerPerson).toBe('0.00');
    await asAdmin.patch(`/api/v1/departures/${created.body.departure.id}`).send({ costPerPerson: '-5' }).expect(400);
    await asAdmin.patch(`/api/v1/departures/${created.body.departure.id}`).send({ costPerPerson: 'cheap' }).expect(400);
    const cleared = await asAdmin.patch(`/api/v1/departures/${created.body.departure.id}`).send({ costPerPerson: '' }).expect(200);
    expect(cleared.body.departure.costPerPerson).toBeNull();
  });

  test('the public search, package and departure answers contain no cost', async () => {
    const search = await request(app).get('/api/v1/search?destination=Istanbul%20(m02cost)').expect(200);
    const pkg = await request(app).get(`/api/v1/packages/${t.pkg.id}`).expect(200);
    const dep = await request(app).get(`/api/v1/departures/${t.departures[0].id}`).expect(200);
    for (const body of [search.body, pkg.body, dep.body]) {
      expect(JSON.stringify(body)).not.toMatch(/costPerPerson|480\.00/);
    }
  });
});
