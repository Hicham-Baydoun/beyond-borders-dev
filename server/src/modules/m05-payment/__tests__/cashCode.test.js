// Cash at a branch: the customer chooses the branch; that branch's administrators get a "Cash to collect" alert,
// take the cash and get a one-time code from it, and type the code on the customer's screen. The right code records
// the CASH payment, confirms the booking and closes the alert; the payment then shows on the Payments page.
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { createApp } = require('../../../app');
const { idle } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m05cash');

let trip;
let hamra;
let jounieh;
let nour; // administrator at Hamra
let asNour;
let asJouniehAdmin;
let asSuper;
const references = [];

beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 40 });
  hamra = await f.branch(`Hamra ${f.label}`);
  jounieh = await f.branch(`Jounieh ${f.label}`);
  nour = await f.staff('ADMINISTRATOR', { fullName: 'Nour Saleh', branchId: hamra.id });
  asNour = await f.loggedIn(app, nour);
  asJouniehAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR', { branchId: jounieh.id }));
  asSuper = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
});
afterEach(() => clock.reset());
afterAll(async () => {
  await prisma.adminAlert.deleteMany({ where: { reference: { in: references } } });
  await f.cleanup();
  await prisma.$disconnect();
});

// A customer of their own (logged in) with a PENDING online booking of $1,300.
async function customerWithBooking(over = {}) {
  const customer = await f.customer({ fullName: 'Karim Haddad' });
  const booking = await f.booking({ departure: trip.departure, customerId: customer.id, travelers: 2, total: 1300, holdUntil: new Date(Date.now() + 60 * 60_000), ...over });
  references.push(booking.reference);
  return { customer, booking, as: await f.loggedIn(app, customer) };
}
// The "Cash to collect" alerts this administrator sees for one booking (alerts are written by a listener).
async function cashAlerts(as, reference, status = 'open') {
  await idle();
  const { alerts } = (await as.get(`/api/v1/admin/alerts?status=${status}`).expect(200)).body;
  return alerts.filter((a) => a.kind === 'CASH_WAITING' && a.reference === reference);
}
const bookingRow = (id) => prisma.booking.findUnique({ where: { id }, include: { payments: true, cashRequests: true } });
const requestCash = async (as, reference, branchId) => (await as.post('/api/v1/payments/cash').send({ reference, branchId }).expect(201)).body.request;
const getCode = async (as, requestId) => (await as.post(`/api/v1/payments/cash-requests/${requestId}/code`).expect(201)).body.code;

describe('cash at a branch, confirmed with a code', () => {
  test('Karim pays $1,300 cash at Hamra: Nour gets an alert, takes the cash, gets a code and types it on his screen', async () => {
    const { booking, as } = await customerWithBooking();
    const options = (await as.get(`/api/v1/payments/cash?reference=${booking.reference}`).expect(200)).body;
    expect(options.request).toBeNull();
    expect(options.branches.map((b) => b.id)).toEqual(expect.arrayContaining([hamra.id, jounieh.id]));

    const request = await requestCash(as, booking.reference, hamra.id);
    expect(request).toMatchObject({ status: 'WAITING', branch: { id: hamra.id }, codeReady: false });

    // Hamra's administrators get the alert; Jounieh's don't, and can't make the code.
    const [alert] = await cashAlerts(asNour, booking.reference);
    expect(alert).toMatchObject({ amount: '1300.00', message: expect.stringMatching(/\$1,300\.00 in cash at Hamra/), cash: { id: request.id, customerName: 'Karim Haddad', codeReady: false } });
    expect(await cashAlerts(asJouniehAdmin, booking.reference)).toEqual([]);
    expect((await asJouniehAdmin.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(403)).body.details.code).toBe('OTHER_BRANCH');

    // Before the cash is taken there is no code to type.
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: '123456' }).expect(409)).body.details.code).toBe('NO_CODE');

    const issued = await asNour.post(`/api/v1/payments/cash-requests/${alert.cash.id}/code`).expect(201);
    expect(issued.body.code).toMatch(/^\d{6}$/);
    expect(issued.body).toMatchObject({ reference: booking.reference, amount: '1300.00' });
    // The alert and the customer's screen know a code is ready, never the code.
    expect((await cashAlerts(asNour, booking.reference))[0].cash).toMatchObject({ codeReady: true, codeIssuedBy: 'Nour Saleh' });
    const ready = (await as.get(`/api/v1/payments/cash?reference=${booking.reference}`)).body.request;
    expect(ready).toMatchObject({ codeReady: true, codeIssuedBy: 'Nour Saleh' });
    expect(JSON.stringify([ready, await cashAlerts(asNour, booking.reference)])).not.toContain(issued.body.code);

    const wrong = issued.body.code === '000000' ? '000001' : '000000';
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: wrong }).expect(400)).body.details.cashCode[0]).toMatch(/4 tries left/);

    const paid = await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: issued.body.code }).expect(201);
    expect(paid.body).toMatchObject({ status: 'CONFIRMED', payment: { method: 'CASH', amount: '1300.00', recordedBy: 'Nour Saleh' } });

    const row = await bookingRow(booking.id);
    expect(row.status).toBe('CONFIRMED');
    expect(row.payments).toHaveLength(1);
    expect(row.payments[0]).toMatchObject({ method: 'CASH', recordedByStaffId: nour.id, receiptNo: `CASH-${String(request.id).padStart(6, '0')}` });
    expect(row.cashRequests[0]).toMatchObject({ status: 'PAID', paymentId: row.payments[0].id, codeHash: null });

    // The alert closed itself, handled by Nour; the payment is on Hamra's Payments page.
    expect(await cashAlerts(asNour, booking.reference)).toEqual([]);
    expect((await cashAlerts(asNour, booking.reference, 'handled'))[0]).toMatchObject({ handledBy: 'Nour Saleh', cash: null });
    const { payments } = (await asNour.get('/api/v1/payments?method=CASH').expect(200)).body;
    expect(payments.find((p) => p.booking?.reference === booking.reference)).toMatchObject({ method: 'CASH', branchName: hamra.name, recordedBy: 'Nour Saleh' });

    // The audit log has every step and never the code.
    const audit = await prisma.auditLogEntry.findMany({ where: { entityId: booking.reference }, select: { action: true, actorName: true, details: true } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['payment.cash_requested', 'payment.cash_code_issued', 'payment.received']));
    expect(audit.find((a) => a.action === 'payment.received').actorName).toBe('Nour Saleh');
    expect(JSON.stringify(audit)).not.toContain(issued.body.code);

    // The same code can't be used twice.
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: issued.body.code }).expect(409)).body.error).toMatch(/already paid/);
  });

  test('5 wrong codes stop the code; a new code from the staff works', async () => {
    const { booking, as } = await customerWithBooking();
    const request = await requestCash(as, booking.reference, hamra.id);
    const first = await getCode(asNour, request.id);
    const wrong = first === '999999' ? '999998' : '999999';
    for (let i = 0; i < 4; i += 1) await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: wrong }).expect(400);
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: wrong }).expect(409)).body.details.code).toBe('CODE_LOCKED');
    // Even the right code no longer works, and the alert shows no code in use.
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: first }).expect(409)).body.details.code).toBe('NO_CODE');
    expect((await cashAlerts(asNour, booking.reference))[0].cash.codeReady).toBe(false);

    const second = await getCode(asNour, request.id);
    await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: second }).expect(201);
    expect((await bookingRow(booking.id)).status).toBe('CONFIRMED');
  });

  test('a code works for 10 minutes; a newer code replaces the older one', async () => {
    const { booking, as } = await customerWithBooking();
    const request = await requestCash(as, booking.reference, hamra.id);
    const old = await getCode(asNour, request.id);
    clock.setNow(new Date(Date.now() + 11 * 60_000));
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: old }).expect(409)).body.details.code).toBe('CODE_EXPIRED');
    clock.reset();

    const fresh = await getCode(asNour, request.id);
    if (fresh !== old) await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: old }).expect(400);
    await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: fresh }).expect(201);
  });

  test("an agent's booking is paid at its own branch, whatever branch is sent, and alerts that branch", async () => {
    const { booking, as } = await customerWithBooking();
    await prisma.booking.update({ where: { id: booking.id }, data: { branchId: jounieh.id, channel: 'AGENT' } });
    const options = (await as.get(`/api/v1/payments/cash?reference=${booking.reference}`).expect(200)).body;
    expect(options).toMatchObject({ fixedBranchId: jounieh.id, branches: [{ id: jounieh.id }] });
    const request = await requestCash(as, booking.reference, hamra.id);
    expect(request.branch.id).toBe(jounieh.id);
    expect((await cashAlerts(asJouniehAdmin, booking.reference))[0].cash.id).toBe(request.id);
    expect(await cashAlerts(asNour, booking.reference)).toEqual([]);
    await as.post('/api/v1/payments/cash/cancel').send({ reference: booking.reference }).expect(200);
  });

  test('choosing another branch moves the alert; going back to the card closes it', async () => {
    const { booking, as } = await customerWithBooking();
    await as.post('/api/v1/payments/cash').send({ reference: booking.reference }).expect(400); // no branch chosen
    await requestCash(as, booking.reference, hamra.id);
    expect(await cashAlerts(asNour, booking.reference)).toHaveLength(1);
    await requestCash(as, booking.reference, jounieh.id);
    let rows = (await bookingRow(booking.id)).cashRequests;
    expect(rows.filter((r) => r.status === 'WAITING')).toEqual([expect.objectContaining({ branchId: jounieh.id })]);
    expect(await cashAlerts(asNour, booking.reference)).toEqual([]);
    expect((await cashAlerts(asNour, booking.reference, 'handled'))[0].handledBy).toMatch(/another branch/);
    expect(await cashAlerts(asJouniehAdmin, booking.reference)).toHaveLength(1);

    expect((await as.post('/api/v1/payments/cash/cancel').send({ reference: booking.reference }).expect(200)).body.cancelled).toBe(true);
    rows = (await bookingRow(booking.id)).cashRequests;
    expect(rows.every((r) => r.status === 'CANCELLED')).toBe(true);
    expect(await cashAlerts(asJouniehAdmin, booking.reference)).toEqual([]);
  });

  test('paid by card meanwhile: the request and the alert close, and the code is refused', async () => {
    const { booking, as } = await customerWithBooking();
    const request = await requestCash(as, booking.reference, hamra.id);
    const code = await getCode(asNour, request.id);
    await as.post('/api/v1/payments/card').send({ reference: booking.reference, cardholder: 'Karim Haddad', cardNumber: '4242424242424242', expiry: '08/30', cvc: '123' }).expect(201);
    await idle();
    expect((await bookingRow(booking.id)).cashRequests[0].status).toBe('CANCELLED');
    expect((await cashAlerts(asNour, booking.reference, 'handled'))[0].handledBy).toBe('System (paid another way)');
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: code }).expect(409)).body.error).toMatch(/already paid/);
    expect((await bookingRow(booking.id)).payments).toHaveLength(1);
  });

  test('only the customer uses their side, only staff the other; a super admin sees and serves every branch', async () => {
    const { booking, as } = await customerWithBooking();
    const request = await requestCash(as, booking.reference, hamra.id);
    const stranger = await f.loggedIn(app, await f.customer());
    await stranger.get(`/api/v1/payments/cash?reference=${booking.reference}`).expect(404);
    await stranger.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: '123456' }).expect(404);
    await as.get('/api/v1/admin/alerts').expect(403);
    await as.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(403);
    await asNour.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(403);

    expect((await cashAlerts(asSuper, booking.reference))[0].cash.id).toBe(request.id);
    const code = await getCode(asSuper, request.id);
    await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: code }).expect(201);
  });

  test('a booking whose hold has ended can no longer be paid in cash', async () => {
    const { booking, as } = await customerWithBooking({ holdUntil: new Date(Date.now() - 1000) });
    expect((await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(409)).body.details.code).toBe('HOLD_ENDED');
    expect(await cashAlerts(asNour, booking.reference)).toEqual([]);
  });
});
