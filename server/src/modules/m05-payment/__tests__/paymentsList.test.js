// The staff Payments page: money received, filtered by card or cash. Card payments show only the brand and the
// last 4 digits. Branch staff see their bookings' payments and the cash taken at their counter; a super admin sees
// all and can pick a branch.
const prisma = require('../../../lib/prisma');
const { createApp } = require('../../../app');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m05list');

const VISA = { cardholder: 'Lina Aoun', cardNumber: '4242 4242 4242 4242', expiry: '08/30', cvc: '123' };

let trip;
let hamra;
let jounieh;
let asHamra;
let asJounieh;
let asSuper;
let card; // a Hamra customer's online booking paid by card
let cash; // a Jounieh customer's online booking paid cash at Hamra's counter
let office; // a Jounieh booking paid by bank transfer at the Jounieh desk

const list = async (as, query = '') => (await as.get(`/api/v1/payments${query}`).expect(200)).body.payments;
const refs = (rows) => rows.map((p) => p.booking?.reference);

beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ price: 500, places: 40 });
  hamra = await f.branch(`Hamra ${f.label}`);
  jounieh = await f.branch(`Jounieh ${f.label}`);
  const hamraAdmin = await f.staff('ADMINISTRATOR', { fullName: 'Nour Saleh', branchId: hamra.id });
  asHamra = await f.loggedIn(app, hamraAdmin);
  asJounieh = await f.loggedIn(app, await f.staff('ADMINISTRATOR', { fullName: 'Sami Khoury', branchId: jounieh.id }));
  asSuper = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));

  const lina = await f.customer({ fullName: 'Lina Aoun', branchId: hamra.id });
  card = await f.booking({ departure: trip.departure, customerId: lina.id, total: 500 });
  await (await f.loggedIn(app, lina)).post('/api/v1/payments/card').send({ reference: card.reference, ...VISA }).expect(201);

  const omar = await f.customer({ fullName: 'Omar Jaber', branchId: jounieh.id });
  cash = await f.booking({ departure: trip.departure, customerId: omar.id, total: 500 });
  const asOmar = await f.loggedIn(app, omar);
  const { request } = (await asOmar.post('/api/v1/payments/cash').send({ reference: cash.reference, branchId: hamra.id }).expect(201)).body;
  const { code } = (await asHamra.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(201)).body;
  await asOmar.post('/api/v1/payments/cash/confirm').send({ reference: cash.reference, cashCode: code }).expect(201);

  office = await f.booking({ departure: trip.departure, customerId: omar.id, total: 500, holdUntil: new Date(Date.now() + 86_400_000) });
  await prisma.booking.update({ where: { id: office.id }, data: { branchId: jounieh.id, channel: 'AGENT' } });
  await asJounieh.post('/api/v1/payments/office').send({ reference: office.reference, amount: '500.00', method: 'BANK_TRANSFER', paidOn: new Date().toISOString().slice(0, 10), receiptNo: 'TRX-55' }).expect(201);
});
afterAll(async () => {
  await prisma.adminAlert.deleteMany({ where: { reference: { in: [card.reference, cash.reference, office.reference] } } });
  await f.cleanup();
  await prisma.$disconnect();
});

describe('staff Payments page', () => {
  test('a card payment shows only its brand and last 4 digits; the full number is nowhere', async () => {
    const rows = await list(asSuper, '?method=CARD');
    const row = rows.find((p) => p.booking?.reference === card.reference);
    expect(row).toMatchObject({ method: 'CARD', amount: '500.00', card: { brand: 'Visa', last4: '4242' }, receiptNo: null, booking: { customerName: 'Lina Aoun' } });
    expect(JSON.stringify(rows)).not.toMatch(/4242424242424242|4242 4242 4242/);
  });

  test('filters: card, cash, bank transfer, or all', async () => {
    const all = refs(await list(asSuper));
    expect(all).toEqual(expect.arrayContaining([card.reference, cash.reference, office.reference]));
    const byCard = await list(asSuper, '?method=CARD');
    expect(byCard.every((p) => p.method === 'CARD')).toBe(true);
    expect(refs(byCard)).not.toContain(cash.reference);
    const byCash = await list(asSuper, '?method=CASH');
    expect(byCash.every((p) => p.method === 'CASH')).toBe(true);
    expect(byCash.find((p) => p.booking?.reference === cash.reference)).toMatchObject({ receiptNo: expect.stringMatching(/^CASH-\d{6}$/), card: null, branchName: hamra.name, recordedBy: 'Nour Saleh' });
    expect(refs(await list(asSuper, '?method=BANK_TRANSFER'))).toEqual(expect.arrayContaining([office.reference]));
    await asSuper.get('/api/v1/payments?method=CHEQUE').expect(400);
  });

  test("branch administrators see their bookings' payments and the cash taken at their counter", async () => {
    // Hamra: its customer's card payment, and the cash taken at its counter for a Jounieh customer.
    const hamraRefs = refs(await list(asHamra));
    expect(hamraRefs).toEqual(expect.arrayContaining([card.reference, cash.reference]));
    expect(hamraRefs).not.toContain(office.reference);
    // Jounieh: its customer's booking paid at Hamra, and its own desk's transfer; not Hamra's card payment.
    const jouniehRefs = refs(await list(asJounieh));
    expect(jouniehRefs).toEqual(expect.arrayContaining([cash.reference, office.reference]));
    expect(jouniehRefs).not.toContain(card.reference);
  });

  test('the count and total cover every matching payment, a page at a time', async () => {
    const first = (await asJounieh.get('/api/v1/payments').expect(200)).body;
    expect(first).toMatchObject({ count: 2, total: '1000.00', page: 1, pageSize: 50 });
    expect((await asJounieh.get('/api/v1/payments?method=CASH').expect(200)).body).toMatchObject({ count: 1, total: '500.00' });

    // 55 more on a Jounieh booking: two pages, no payment on both, same count and total on each.
    await prisma.payment.createMany({
      data: Array.from({ length: 55 }, (_, i) => ({ bookingId: office.id, type: 'PAYMENT', method: 'BANK_TRANSFER', amount: 10, receiptNo: `PAGE-${i}`, paidOn: new Date(Date.now() - (i + 1) * 60_000) })),
    });
    const page1 = (await asJounieh.get('/api/v1/payments').expect(200)).body;
    const page2 = (await asJounieh.get('/api/v1/payments?page=2').expect(200)).body;
    expect(page1).toMatchObject({ count: 57, total: '1550.00' });
    expect(page2).toMatchObject({ count: 57, total: '1550.00', page: 2 });
    expect(page1.payments).toHaveLength(50);
    expect(page2.payments).toHaveLength(7);
    const ids = [...page1.payments, ...page2.payments].map((p) => p.id);
    expect(new Set(ids).size).toBe(57);
    await asJounieh.get('/api/v1/payments?page=0').expect(400);
  });

  test('a super admin can pick a branch; customers get 403', async () => {
    const onlyHamra = refs(await list(asSuper, `?branchId=${hamra.id}`));
    expect(onlyHamra).toEqual(expect.arrayContaining([cash.reference]));
    expect(onlyHamra).not.toContain(office.reference);
    const asCustomer = await f.loggedIn(app, await f.customer());
    await asCustomer.get('/api/v1/payments').expect(403);
  });
});
