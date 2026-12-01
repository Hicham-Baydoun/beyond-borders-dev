// ENH-02 (KAN-107): child and infant prices by age on the departure date, frozen per traveler, the same total
// on the review step, in the Stripe amount and on the invoice.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const gateway = require('../../../adapters/paymentGateway');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m04ageprice');
// A fixed day before every 2027 departure of this file, so the tests do not depend on today's date.
const BASE = new Date('2027-03-01T09:00:00Z');

// The departure of f.trip() is 2027-06-12.
const traveler = (fullName, dateOfBirth) => ({
  fullName,
  dateOfBirth,
  passportNo: 'LR 1048372',
  passportExpiry: '2030-01-01',
});
const family = [
  traveler('Rana Khoury', '1988-04-02'),
  traveler('Sami Khoury', '1986-09-20'),
  traveler('Lea Khoury', '2020-03-01'), // 7 on the departure date
  traveler('Jad Khoury', '2026-01-15'), // 1 on the departure date
];
const binary = (req) =>
  req.buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

let trip;
let plain;
let rana;
let asRana;
let asAgent;
beforeAll(async () => {
  clock.setNow(BASE);
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 30 });
  await prisma.package.update({ where: { id: trip.pkg.id }, data: { childPercent: 75, infantPercent: 10 } });
  plain = await f.trip({ price: 650, places: 30, name: 'Antalya' }); // no child or infant rates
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

const book = (departure, travelers) => asRana.post('/api/v1/bookings').send({ departureId: departure.id, travelers });

describe('ENH-02 child and infant prices', () => {
  test('the package page and the booking page show the child and infant prices', async () => {
    const pkg = (await asRana.get(`/api/v1/packages/${trip.pkg.id}`).expect(200)).body.package;
    expect(pkg.fromPrice).toMatchObject({ pricePerPerson: '650.00', childPrice: '487.50', infantPrice: '65.00' });
    const dep = (await asRana.get(`/api/v1/departures/${trip.departure.id}`).expect(200)).body.departure;
    expect(dep).toMatchObject({ pricePerPerson: '650.00', childPrice: '487.50', infantPrice: '65.00' });
  });

  test('2 adults, a 7-year-old and a 1-year-old cost $1,852.50 on the review step, in Stripe and on the invoice', async () => {
    const created = (await book(trip.departure, family).expect(201)).body.booking;
    expect(created.totalPrice).toBe('1852.50');

    // Review step
    const b = (await asRana.get(`/api/v1/bookings/${created.reference}`).expect(200)).body.booking;
    expect(b.totalPrice).toBe('1852.50');
    expect(b.priceLines).toEqual([
      { category: 'ADULT', label: 'Adult', unitPrice: '650.00', count: 2, amount: '1300.00' },
      { category: 'CHILD', label: 'Child (2-11)', unitPrice: '487.50', count: 1, amount: '487.50' },
      { category: 'INFANT', label: 'Infant (under 2)', unitPrice: '65.00', count: 1, amount: '65.00' },
    ]);
    expect(b.travelers.map((t) => [t.fullName, t.priceCategory, t.price])).toEqual([
      ['Rana Khoury', 'ADULT', '650.00'],
      ['Sami Khoury', 'ADULT', '650.00'],
      ['Lea Khoury', 'CHILD', '487.50'],
      ['Jad Khoury', 'INFANT', '65.00'],
    ]);

    // Stripe: the full amount, one line per category
    const create = jest
      .spyOn(gateway, 'createCheckout')
      .mockResolvedValue({ id: 'cs_test_age', url: 'https://checkout.stripe.com/c/pay/cs_test_age' });
    await asRana.post('/api/v1/payments/checkout').send({ reference: b.reference }).expect(200);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 185250,
        lines: [
          { name: 'Adult', unitAmountCents: 65000, quantity: 2 },
          { name: 'Child (2-11)', unitAmountCents: 48750, quantity: 1 },
          { name: 'Infant (under 2)', unitAmountCents: 6500, quantity: 1 },
        ],
      }),
    );

    // Invoice, once paid (an office payment of the full total)
    await asAgent
      .post('/api/v1/payments/office')
      .send({ reference: b.reference, amount: '1852.50', method: 'CASH', paidOn: '2026-11-30', receiptNo: 'R-AGE-1' })
      .expect(201);
    const pdf = (await binary(asRana.get(`/api/v1/documents/invoice/${b.reference}`)).expect(200)).body.toString(
      'latin1',
    );
    for (const text of [
      'Adult: $650.00 x 2',
      'Child \\(2-11\\): $487.50 x 1',
      'Infant \\(under 2\\): $65.00 x 1',
      '$1,852.50',
    ]) {
      expect(pdf).toContain(text);
    }
    // The traveler list wraps over two lines; read the text back without the PDF line breaks.
    const shown = [...pdf.matchAll(/\((.*?[^\\])\) Tj/g)].map((m) => m[1].replace(/\\([()\\])/g, '$1')).join(' ');
    expect(shown).toContain('Lea Khoury (Child, $487.50), Jad Khoury (Infant, $65.00)');
  });

  test('a child who turns 12 before the departure date pays the adult price; one who is still 11 pays the child price', async () => {
    const r = (
      await book(trip.departure, [
        traveler('Turned Twelve', '2015-06-10'),
        traveler('Still Eleven', '2015-06-13'),
      ]).expect(201)
    ).body.booking;
    const b = (await asRana.get(`/api/v1/bookings/${r.reference}`).expect(200)).body.booking;
    expect(b.travelers.map((t) => [t.priceCategory, t.price])).toEqual([
      ['ADULT', '650.00'],
      ['CHILD', '487.50'],
    ]);
    expect(b.totalPrice).toBe('1137.50');
  });

  test('a package without child or infant rates charges everyone the adult price, as before', async () => {
    const r = (await book(plain.departure, family).expect(201)).body.booking;
    expect(r.totalPrice).toBe('2600.00');
    const b = (await asRana.get(`/api/v1/bookings/${r.reference}`).expect(200)).body.booking;
    expect(b.travelers.every((t) => t.priceCategory === 'ADULT' && t.price === '650.00')).toBe(true);
    expect(b.priceLines).toEqual([
      { category: 'ADULT', label: 'Adult', unitPrice: '650.00', count: 4, amount: '2600.00' },
    ]);
  });
});

describe('FR-BKG-05 traveler changes across a price category', () => {
  test('a customer is asked to contact the agency; an agent can make the change and the total follows', async () => {
    const r = (
      await book(trip.departure, [traveler('Rana Khoury', '1988-04-02'), traveler('Lea Khoury', '2020-03-01')]).expect(
        201,
      )
    ).body.booking;
    const before = (await asRana.get(`/api/v1/bookings/${r.reference}`).expect(200)).body.booking;
    expect(before.totalPrice).toBe('1137.50');
    const edit = (dob) =>
      before.travelers.map((t) => ({
        id: t.id,
        fullName: t.fullName,
        dateOfBirth: t.fullName === 'Lea Khoury' ? dob : t.dateOfBirth,
        passportNo: 'LR1048372',
        passportExpiry: t.passportExpiry,
      }));

    // A correction that keeps her a child is fine for the customer, and the price stays.
    const same = (
      await asRana
        .patch(`/api/v1/bookings/${r.reference}/travelers`)
        .send({ travelers: edit('2019-03-01') })
        .expect(200)
    ).body.booking;
    expect(same.totalPrice).toBe('1137.50');

    // Her real date of birth makes her an adult: the customer is stopped.
    const refused = await asRana
      .patch(`/api/v1/bookings/${r.reference}/travelers`)
      .send({ travelers: edit('2010-03-01') })
      .expect(409);
    expect(refused.body.error).toBe(
      'With this date of birth, Lea Khoury would pay the adult price, which changes the booking total. Please contact the agency to make this change.',
    );

    // The agent makes the change and sees the new total.
    const changed = (
      await asAgent
        .patch(`/api/v1/bookings/${r.reference}/travelers`)
        .send({ travelers: edit('2010-03-01') })
        .expect(200)
    ).body.booking;
    expect(changed.totalPrice).toBe('1300.00');
    expect(changed.travelers.map((t) => t.priceCategory)).toEqual(['ADULT', 'ADULT']);
  });
});
