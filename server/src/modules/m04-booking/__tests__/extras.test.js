// ENH-04 (KAN-109): optional extras at booking. Frozen on the booking, in the total, Stripe, the invoice, the refund
// and the sales report.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const gateway = require('../../../adapters/paymentGateway');
const { calculateRefund } = require('../refund');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m04extras');
// A fixed day before every 2027 departure of this file, so the tests do not depend on today's date.
const BASE = new Date('2027-03-01T09:00:00Z');

const traveler = (fullName) => ({
  fullName,
  dateOfBirth: '1988-04-02',
  passportNo: 'LR 1048372',
  passportExpiry: '2030-01-01',
});
const three = [traveler('Rana Khoury'), traveler('Sami Khoury'), traveler('Mona Haddad')];
const binary = (req) =>
  req.buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

let trip;
let insurance;
let transfer;
let asRana;
let asAdmin;
let asHeadOffice;
beforeAll(async () => {
  clock.setNow(BASE);
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 30 });
  asRana = await f.loggedIn(app, await f.customer());
  asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
  asHeadOffice = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  insurance = (
    await asAdmin
      .post(`/api/v1/packages/${trip.pkg.id}/extras`)
      .send({ name: 'Travel insurance', price: '25', per: 'PERSON', refundable: false })
      .expect(201)
  ).body.extra;
  transfer = (
    await asAdmin
      .post(`/api/v1/packages/${trip.pkg.id}/extras`)
      .send({ name: 'Airport transfer', price: '40', per: 'BOOKING', refundable: true })
      .expect(201)
  ).body.extra;
});
afterEach(() => jest.restoreAllMocks());
afterAll(async () => {
  clock.reset();
  await f.cleanup();
  await prisma.$disconnect();
});

const book = (extras) =>
  asRana.post('/api/v1/bookings').send({ departureId: trip.departure.id, travelers: three, extras });

describe('ENH-04 extras', () => {
  test('the package page and the booking page list the active extras', async () => {
    const pkg = (await asRana.get(`/api/v1/packages/${trip.pkg.id}`).expect(200)).body.package;
    expect(pkg.extras).toEqual([
      { id: insurance.id, name: 'Travel insurance', price: '25.00', per: 'PERSON', refundable: false, active: true },
      { id: transfer.id, name: 'Airport transfer', price: '40.00', per: 'BOOKING', refundable: true, active: true },
    ]);
    const dep = (await asRana.get(`/api/v1/departures/${trip.departure.id}`).expect(200)).body.departure;
    expect(dep.extras).toHaveLength(2);
  });

  test('TC-ENH-04-01: insurance at $25 per person for 3 travelers plus a $40 transfer adds $115 on the review step, in Stripe and on the invoice', async () => {
    const r = (await book([insurance.id, transfer.id]).expect(201)).body.booking;
    expect(r.totalPrice).toBe('2065.00'); // 3 x $650 + $115
    const b = (await asRana.get(`/api/v1/bookings/${r.reference}`).expect(200)).body.booking;
    expect(
      b.priceLines.filter((l) => l.category === 'EXTRA').map((l) => [l.label, l.unitPrice, l.count, l.amount]),
    ).toEqual([
      ['Travel insurance', '25.00', 3, '75.00'],
      ['Airport transfer', '40.00', 1, '40.00'],
    ]);

    const create = jest
      .spyOn(gateway, 'createCheckout')
      .mockResolvedValue({ id: 'cs_test_extra', url: 'https://checkout.stripe.com/c/pay/cs_test_extra' });
    await asRana.post('/api/v1/payments/checkout').send({ reference: r.reference }).expect(200);
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        amountCents: 206500,
        lines: [
          { name: 'Adult', unitAmountCents: 65000, quantity: 3 },
          { name: 'Travel insurance', unitAmountCents: 2500, quantity: 3 },
          { name: 'Airport transfer', unitAmountCents: 4000, quantity: 1 },
        ],
      }),
    );

    await prisma.booking.update({
      where: { reference: r.reference },
      data: { status: 'CONFIRMED', confirmedAt: clock.now() },
    });
    const pdf = (await binary(asRana.get(`/api/v1/documents/invoice/${r.reference}`)).expect(200)).body.toString(
      'latin1',
    );
    for (const text of ['Travel insurance: $25.00 x 3', '$75.00', 'Airport transfer: $40.00 x 1', '$2,065.00'])
      expect(pdf).toContain(text);
    const itinerary = (
      await binary(asRana.get(`/api/v1/documents/itinerary/${r.reference}`)).expect(200)
    ).body.toString('latin1');
    expect(itinerary).toContain('Extras: Travel insurance, Airport transfer');
  });

  test('TC-ENH-04-02: taking an extra off the package does not change existing bookings, and new bookings cannot choose it', async () => {
    const r = (await book([transfer.id]).expect(201)).body.booking;
    await asAdmin.patch(`/api/v1/extras/${transfer.id}`).send({ active: false }).expect(200);
    const b = (await asRana.get(`/api/v1/bookings/${r.reference}`).expect(200)).body.booking;
    expect(b.totalPrice).toBe('1990.00');
    expect(b.extras).toEqual([expect.objectContaining({ name: 'Airport transfer', amount: '40.00' })]);
    const refused = await book([transfer.id]).expect(400);
    expect(refused.body.details.extras).toEqual([
      'One of the extras is no longer offered on this trip. Refresh the page and choose the extras again.',
    ]);
    await asAdmin.patch(`/api/v1/extras/${transfer.id}`).send({ active: true }).expect(200);
  });

  test('a cancellation refunds the trip by the rules, refundable extras in full, and never the insurance', async () => {
    const r = (await book([insurance.id, transfer.id]).expect(201)).body.booking;
    const b = await prisma.booking.update({
      where: { reference: r.reference },
      data: { status: 'CONFIRMED', confirmedAt: clock.now() },
    });
    await prisma.payment.create({
      data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: 2065, receiptNo: 'R-EXTRA' },
    });
    const quote = (await asRana.get(`/api/v1/bookings/${r.reference}/refund-quote`).expect(200)).body.quote;
    // More than 30 days before: 90% of the $1,950 trip, plus the $40 transfer; the $75 insurance is kept.
    expect(quote).toMatchObject({
      amountPaid: '2065.00',
      percent: 90,
      tripRefund: '1755.00',
      extrasRefund: '40.00',
      refundAmount: '1795.00',
    });
  });

  test('the refund calculation on its own', () => {
    const rules = [{ minDaysBefore: 0, maxDaysBefore: 14, refundPercent: 0 }];
    expect(
      calculateRefund({
        amountPaid: '2065',
        departureDate: '2027-06-12',
        today: '2027-06-01',
        rules,
        extras: { refundable: '40', nonRefundable: '75' },
      }),
    ).toMatchObject({
      tripRefund: '0.00',
      extrasRefund: '40.00',
      refundAmount: '40.00',
    });
    expect(
      calculateRefund({
        amountPaid: '0',
        departureDate: '2027-06-12',
        today: '2027-06-01',
        rules,
        extras: { refundable: '40', nonRefundable: '75' },
      }).refundAmount,
    ).toBe('0.00');
  });

  test('TC-ENH-04-03: the sales report shows the extras total apart, and its lines still add up', async () => {
    const r = (await book([insurance.id, transfer.id]).expect(201)).body.booking;
    const b = await prisma.booking.update({
      where: { reference: r.reference },
      data: { status: 'CONFIRMED', confirmedAt: clock.now() },
    });
    await prisma.payment.create({
      data: {
        bookingId: b.id,
        type: 'PAYMENT',
        method: 'CASH',
        amount: 2065,
        receiptNo: 'R-SALES',
        paidOn: new Date('2033-05-10T12:00:00Z'),
      },
    });
    const report = (
      await asHeadOffice.get('/api/v1/reports/sales?from=2033-05-01&to=2033-05-31&groupBy=day').expect(200)
    ).body.report;
    expect(report.rows).toEqual([
      { key: '2033-05-10', bookings: 1, sales: '2065.00', extras: '115.00', refunds: '0.00' },
    ]);
    expect(report.totals).toMatchObject({ sales: '2065.00', extras: '115.00' });
    expect(report.columns.map((c) => c.label)).toContain('Of which extras');
  });
});
