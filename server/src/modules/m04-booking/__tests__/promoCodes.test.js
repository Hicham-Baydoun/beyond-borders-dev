// ENH-05 (KAN-110): promo codes. One discount only (BR-01), uses reserved under a row lock, released by an expired
// hold, shown on the invoice and in the sales report.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m04promo');
// A fixed day before every 2027 departure of this file, so the tests do not depend on today's date.
const BASE = new Date('2027-03-01T09:00:00Z');

const traveler = (fullName) => ({
  fullName,
  dateOfBirth: '1988-04-02',
  passportNo: 'LR 1048372',
  passportExpiry: '2030-01-01',
});
const binary = (req) =>
  req.buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
const CODES = ['SUMMER10-T', 'SAVE5-T', 'FIFTY-T', 'OLD-T'];

let trip;
let discounted;
let asRana;
let asSami;
let asAdmin;
let asHeadOffice;
beforeAll(async () => {
  clock.setNow(BASE);
  await f.cleanup();
  await prisma.promoCode.deleteMany({ where: { code: { in: CODES } } });
  trip = await f.trip({ price: 650, places: 40 });
  discounted = await f.trip({ price: 650, places: 40, name: 'Antalya' });
  await prisma.promotion.create({
    data: {
      packageId: discounted.pkg.id,
      name: 'Early Bird',
      type: 'DISCOUNT',
      value: 15,
      startDate: new Date('2026-01-01'),
      endDate: new Date('2030-12-31'),
    },
  });
  asRana = await f.loggedIn(app, await f.customer());
  asSami = await f.loggedIn(app, await f.customer({ fullName: 'Sami Test' }));
  asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
  asHeadOffice = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  const code = (body) =>
    asAdmin
      .post('/api/v1/promo-codes')
      .send({ validFrom: '2026-01-01', validTo: '2030-12-31', ...body })
      .expect(201);
  await code({ code: 'summer10-t', kind: 'PERCENT', value: '10', maxUses: 2 });
  await code({ code: 'SAVE5-T', kind: 'PERCENT', value: '5' });
  await code({ code: 'FIFTY-T', kind: 'AMOUNT', value: '50', maxPerCustomer: 1, packageIds: [trip.pkg.id] });
  await code({ code: 'OLD-T', kind: 'PERCENT', value: '20', validFrom: '2026-01-01', validTo: '2026-01-31' });
});
afterEach(() => clock.setNow(BASE));
afterAll(async () => {
  clock.reset();
  await f.cleanup();
  await prisma.promoCode.deleteMany({ where: { code: { in: CODES } } });
  await prisma.$disconnect();
});

const book = (as, departure, promoCode, n = 1) =>
  as.post('/api/v1/bookings').send({
    departureId: departure.id,
    travelers: Array.from({ length: n }, (_, i) => traveler(`Traveler ${i + 1}`)),
    promoCode,
  });
const pay = (reference) =>
  prisma.booking.update({ where: { reference }, data: { status: 'CONFIRMED', confirmedAt: clock.now() } });
const quote = (departure, travelers, promoCode) =>
  asRana.post('/api/v1/bookings/quote').send({ departureId: departure.id, travelers, promoCode }).expect(200);

describe('ENH-05 promo codes', () => {
  test('codes are case-insensitive and stored upper-case; a duplicate name is refused', async () => {
    const list = (await asAdmin.get('/api/v1/promo-codes').expect(200)).body.promoCodes;
    expect(list.map((c) => c.code)).toEqual(expect.arrayContaining(['SUMMER10-T', 'SAVE5-T']));
    const dup = await asAdmin
      .post('/api/v1/promo-codes')
      .send({ code: 'Summer10-t', kind: 'PERCENT', value: '10', validFrom: '2026-01-01', validTo: '2030-12-31' })
      .expect(400);
    expect(dup.body.details.code).toEqual(['A code with this name already exists. Choose another name.']);
  });

  test('TC-ENH-05-01: SUMMER10 (10%, limit 2): after two paid bookings, the third is refused with "This code has been used up."', async () => {
    const first = (await book(asRana, trip.departure, 'summer10-t', 2).expect(201)).body.booking;
    expect(first).toMatchObject({ totalPrice: '1170.00', promoCode: 'SUMMER10-T', promoDiscount: '130.00' });
    expect(first.priceLines).toContainEqual({
      category: 'PROMO',
      label: 'Code SUMMER10-T',
      unitPrice: '-130.00',
      count: 1,
      amount: '-130.00',
    });
    await pay(first.reference);
    const second = (await book(asSami, trip.departure, 'SUMMER10-T').expect(201)).body.booking;
    await pay(second.reference);
    const third = await book(asRana, trip.departure, 'SUMMER10-T').expect(400);
    expect(third.body.details.promoCode).toEqual(['This code has been used up. Remove it or use another code.']);
  });

  test('TC-ENH-05-02: a 5% code on a trip with a 15% discount keeps the 15%, and the customer sees why', async () => {
    const q = (await quote(discounted.departure, [{ dateOfBirth: '' }], 'SAVE5-T')).body.quote;
    expect(q).toMatchObject({ totalPrice: '552.50', promo: null });
    expect(q.promoNotice).toBe(
      'The 15% Early Bird on this trip saves you more than the code SAVE5-T (5%), so we kept it. Only one discount applies.',
    );
    const res = await book(asRana, discounted.departure, 'SAVE5-T').expect(201);
    expect(res.body.booking).toMatchObject({ totalPrice: '552.50', promoCode: null });
    expect(res.body.message).toContain('so we kept it');
  });

  test('a fixed amount comes off the trip price, once for the booking', async () => {
    expect((await quote(trip.departure, [{}, {}], 'FIFTY-T')).body.quote).toMatchObject({
      totalPrice: '1250.00',
      promo: { code: 'FIFTY-T', discount: '50.00' },
    });
  });

  test('TC-ENH-05-03: an expired hold gives its use back; the invoice shows the code and the amount saved', async () => {
    const held = (await book(asSami, trip.departure, 'FIFTY-T').expect(201)).body.booking;
    // One per customer: not again while the hold runs.
    expect((await book(asSami, trip.departure, 'FIFTY-T').expect(400)).body.details.promoCode).toEqual([
      'You have already used this code as many times as it allows. Remove it or use another code.',
    ]);
    clock.setNow(new Date(clock.now().getTime() + 20 * 60_000)); // 20 minutes later: the 15-minute hold has run out
    const again = (await book(asSami, trip.departure, 'FIFTY-T').expect(201)).body.booking;
    expect(again.totalPrice).toBe('600.00');
    expect(again.reference).not.toBe(held.reference);
    clock.setNow(BASE);
    await pay(again.reference);
    const pdf = (await binary(asSami.get(`/api/v1/documents/invoice/${again.reference}`)).expect(200)).body.toString(
      'latin1',
    );
    for (const text of ['Code FIFTY-T: -$50.00 x 1', '$600.00']) expect(pdf).toContain(text);
  });

  test('wrong trip, unknown, expired and deactivated codes are refused with a clear message', async () => {
    const msg = async (departure, code) => (await book(asRana, departure, code).expect(400)).body.details.promoCode[0];
    expect(await msg(discounted.departure, 'FIFTY-T')).toBe(
      'This code is not valid for this trip. Remove it or use another code.',
    );
    expect(await msg(trip.departure, 'NOPE-T')).toBe(
      "We don't know this code. Check the spelling, or leave the field empty.",
    );
    expect(await msg(trip.departure, 'OLD-T')).toBe('This code has expired. Remove it or use another code.');
    const save5 = (await asAdmin.get('/api/v1/promo-codes').expect(200)).body.promoCodes.find(
      (c) => c.code === 'SAVE5-T',
    );
    await asAdmin.patch(`/api/v1/promo-codes/${save5.id}`).send({ active: false }).expect(200);
    expect(await msg(trip.departure, 'SAVE5-T')).toBe('This code is no longer valid. Remove it or use another code.');
  });

  test('the admin list shows uses and revenue, and the sales report can be filtered by code', async () => {
    const summer = (await asAdmin.get('/api/v1/promo-codes').expect(200)).body.promoCodes.find(
      (c) => c.code === 'SUMMER10-T',
    );
    expect(summer).toMatchObject({ uses: 2, paidBookings: 2, revenue: '1755.00', saved: '195.00' });
    const b = await prisma.booking.findFirst({ where: { promoCodeId: summer.id }, orderBy: { id: 'asc' } });
    await prisma.payment.create({
      data: {
        bookingId: b.id,
        type: 'PAYMENT',
        method: 'CASH',
        amount: b.totalPrice,
        receiptNo: 'R-PROMO',
        paidOn: new Date('2034-02-10T12:00:00Z'),
      },
    });
    const r = (
      await asHeadOffice
        .get(`/api/v1/reports/sales?from=2034-02-01&to=2034-02-28&groupBy=month&promoCodeId=${summer.id}`)
        .expect(200)
    ).body.report;
    expect(r.totals).toMatchObject({ bookings: 1, sales: '1170.00' });
  });
});
