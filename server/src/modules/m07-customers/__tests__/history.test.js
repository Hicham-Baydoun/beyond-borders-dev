// FR-CUS-03: every booking of a customer, in every status, newest first, for the customer and for staff.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m07hist');

let rana;
let refsNewestFirst;
beforeAll(async () => {
  await f.cleanup();
  const t = await f.trip();
  rana = await f.customer({ fullName: 'Rana Khoury' });
  refsNewestFirst = [];
  const statuses = ['CONFIRMED', 'CANCELLED', 'REFUNDED', 'EXPIRED', 'COMPLETED'];
  for (const [i, status] of statuses.entries()) {
    const b = await f.booking({ departure: t.departure, customerId: rana.id, status, travelers: 2, total: 1300, holdUntil: new Date('2027-01-01T00:00:00Z') });
    await prisma.booking.update({ where: { id: b.id }, data: { createdAt: new Date(Date.UTC(2027, 0, 1 + i)) } });
    refsNewestFirst.unshift(b.reference);
  }
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-CUS-03 booking history', () => {
  test('TC-CUS-03-01: Rana sees all 5 bookings newest first; the expired one still shows travelers, dates and total', async () => {
    const asRana = await f.loggedIn(app, rana);
    const list = await asRana.get('/api/v1/bookings').expect(200);
    expect(list.body.bookings.map((b) => b.reference)).toEqual(refsNewestFirst);
    expect(list.body.bookings.map((b) => b.status)).toEqual(['COMPLETED', 'EXPIRED', 'REFUNDED', 'CANCELLED', 'CONFIRMED']);
    const expired = list.body.bookings.find((b) => b.status === 'EXPIRED');
    const page = await asRana.get(`/api/v1/bookings/${expired.reference}`).expect(200);
    expect(page.body.booking).toMatchObject({ status: 'EXPIRED', totalPrice: '1300.00', departure: { departureDate: '2027-06-12', returnDate: '2027-06-16' } });
    expect(page.body.booking.travelers).toHaveLength(2);
  });

  test("TC-CUS-03-02: an agent sees the same 5 bookings on Rana's record and can open any of them", async () => {
    const asNour = await f.loggedIn(app, await f.staff('AGENT'));
    const list = await asNour.get(`/api/v1/bookings?customerId=${rana.id}`).expect(200);
    expect(list.body.bookings.map((b) => b.reference)).toEqual(refsNewestFirst);
    for (const ref of refsNewestFirst) await asNour.get(`/api/v1/bookings/${ref}`).expect(200);
  });
});
