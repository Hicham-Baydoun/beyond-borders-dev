// Cash at a branch: the customer chooses the branch, a staff member there takes the cash and gets a one-time code,
// and types it on the customer's screen. The right code records the CASH payment and confirms the booking.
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
let nour; // agent at Hamra
let asNour;
let asJouniehAgent;
let asSuper;

beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ price: 650, places: 40 });
  hamra = await f.branch(`Hamra ${f.label}`);
  jounieh = await f.branch(`Jounieh ${f.label}`);
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh', branchId: hamra.id });
  asNour = await f.loggedIn(app, nour);
  asJouniehAgent = await f.loggedIn(app, await f.staff('ADMINISTRATOR', { branchId: jounieh.id }));
  asSuper = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
});
afterEach(() => clock.reset());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

// A customer of their own (logged in) with a PENDING online booking of $1,300.
async function customerWithBooking(over = {}) {
  const customer = await f.customer({ fullName: 'Karim Haddad' });
  const booking = await f.booking({ departure: trip.departure, customerId: customer.id, travelers: 2, total: 1300, holdUntil: new Date(Date.now() + 60 * 60_000), ...over });
  return { customer, booking, as: await f.loggedIn(app, customer) };
}
const waiting = async (as) => (await as.get('/api/v1/payments/cash-requests').expect(200)).body.requests;
const bookingRow = (id) => prisma.booking.findUnique({ where: { id }, include: { payments: true, cashRequests: true } });

describe('cash at a branch, confirmed with a code', () => {
  test('Karim pays $1,300 cash at Hamra: Nour takes it, gets a code and types it on his screen; the booking is confirmed', async () => {
    const { booking, as } = await customerWithBooking();
    const options = (await as.get(`/api/v1/payments/cash?reference=${booking.reference}`).expect(200)).body;
    expect(options.request).toBeNull();
    expect(options.branches.map((b) => b.id)).toEqual(expect.arrayContaining([hamra.id, jounieh.id]));

    const requested = await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(201);
    expect(requested.body.request).toMatchObject({ status: 'WAITING', branch: { id: hamra.id }, codeReady: false });

    // Hamra sees Karim waiting; Jounieh does not, and can't make his code.
    const list = await waiting(asNour);
    const mine = list.find((r) => r.booking?.reference === booking.reference);
    expect(mine).toMatchObject({ booking: { customerName: 'Karim Haddad', totalPrice: '1300.00' }, codeReady: false });
    expect((await waiting(asJouniehAgent)).some((r) => r.booking?.reference === booking.reference)).toBe(false);
    expect((await asJouniehAgent.post(`/api/v1/payments/cash-requests/${mine.id}/code`).expect(403)).body.details.code).toBe('OTHER_BRANCH');

    // Before the cash is taken there is no code to type.
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: '123456' }).expect(409)).body.details.code).toBe('NO_CODE');

    const issued = await asNour.post(`/api/v1/payments/cash-requests/${mine.id}/code`).expect(201);
    expect(issued.body.code).toMatch(/^\d{6}$/);
    expect(issued.body).toMatchObject({ reference: booking.reference, amount: '1300.00' });
    // The customer's screen knows a code is ready, never the code.
    const ready = (await as.get(`/api/v1/payments/cash?reference=${booking.reference}`)).body.request;
    expect(ready).toMatchObject({ codeReady: true, codeIssuedBy: 'Nour Saleh' });
    expect(JSON.stringify(ready)).not.toContain(issued.body.code);

    const wrong = issued.body.code === '000000' ? '000001' : '000000';
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: wrong }).expect(400)).body.details.cashCode[0]).toMatch(/4 tries left/);

    const paid = await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: issued.body.code }).expect(201);
    expect(paid.body).toMatchObject({ status: 'CONFIRMED', payment: { method: 'CASH', amount: '1300.00', recordedBy: 'Nour Saleh' } });

    const row = await bookingRow(booking.id);
    expect(row.status).toBe('CONFIRMED');
    expect(row.payments).toHaveLength(1);
    expect(row.payments[0]).toMatchObject({ method: 'CASH', recordedByStaffId: nour.id, receiptNo: `CASH-${String(mine.id).padStart(6, '0')}` });
    expect(row.cashRequests[0]).toMatchObject({ status: 'PAID', paymentId: row.payments[0].id, codeHash: null });
    expect((await waiting(asNour)).some((r) => r.booking?.reference === booking.reference)).toBe(false);

    // The audit log has every step and never the code.
    await idle();
    const audit = await prisma.auditLogEntry.findMany({ where: { entityId: booking.reference }, select: { action: true, actorName: true, details: true } });
    expect(audit.map((a) => a.action)).toEqual(expect.arrayContaining(['payment.cash_requested', 'payment.cash_code_issued', 'payment.received']));
    expect(audit.find((a) => a.action === 'payment.received').actorName).toBe('Nour Saleh');
    expect(JSON.stringify(audit)).not.toContain(issued.body.code);

    // The same code can't be used twice.
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: issued.body.code }).expect(409)).body.error).toMatch(/already paid/);
  });

  test('5 wrong codes stop the code; a new code from the staff works', async () => {
    const { booking, as } = await customerWithBooking();
    const { request } = (await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(201)).body;
    const first = (await asNour.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(201)).body.code;
    const wrong = first === '999999' ? '999998' : '999999';
    for (let i = 0; i < 4; i += 1) await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: wrong }).expect(400);
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: wrong }).expect(409)).body.details.code).toBe('CODE_LOCKED');
    // Even the right code no longer works.
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: first }).expect(409)).body.details.code).toBe('NO_CODE');

    const second = (await asNour.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(201)).body.code;
    await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: second }).expect(201);
    expect((await bookingRow(booking.id)).status).toBe('CONFIRMED');
  });

  test('a code works for 10 minutes; a newer code replaces the older one', async () => {
    const { booking, as } = await customerWithBooking();
    const { request } = (await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(201)).body;
    const old = (await asNour.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(201)).body.code;
    clock.setNow(new Date(Date.now() + 11 * 60_000));
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: old }).expect(409)).body.details.code).toBe('CODE_EXPIRED');
    clock.reset();

    const fresh = (await asNour.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(201)).body.code;
    if (fresh !== old) await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: old }).expect(400);
    await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: fresh }).expect(201);
  });

  test("an agent's booking is paid at its own branch, whatever branch is sent", async () => {
    const { booking, as } = await customerWithBooking();
    await prisma.booking.update({ where: { id: booking.id }, data: { branchId: jounieh.id, channel: 'AGENT' } });
    const options = (await as.get(`/api/v1/payments/cash?reference=${booking.reference}`).expect(200)).body;
    expect(options).toMatchObject({ fixedBranchId: jounieh.id, branches: [{ id: jounieh.id }] });
    const { request } = (await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(201)).body;
    expect(request.branch.id).toBe(jounieh.id);
    expect((await waiting(asJouniehAgent)).some((r) => r.id === request.id)).toBe(true);
  });

  test('choosing another branch replaces the waiting request; going back to the card closes it', async () => {
    const { booking, as } = await customerWithBooking();
    await as.post('/api/v1/payments/cash').send({ reference: booking.reference }).expect(400); // no branch chosen
    await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(201);
    await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: jounieh.id }).expect(201);
    let rows = (await bookingRow(booking.id)).cashRequests;
    expect(rows.filter((r) => r.status === 'WAITING')).toEqual([expect.objectContaining({ branchId: jounieh.id })]);

    expect((await as.post('/api/v1/payments/cash/cancel').send({ reference: booking.reference }).expect(200)).body.cancelled).toBe(true);
    rows = (await bookingRow(booking.id)).cashRequests;
    expect(rows.every((r) => r.status === 'CANCELLED')).toBe(true);
  });

  test('paid by card meanwhile: the waiting request closes and the code is refused', async () => {
    const { booking, as } = await customerWithBooking();
    const { request } = (await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(201)).body;
    const code = (await asNour.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(201)).body.code;
    await as.post('/api/v1/payments/card').send({ reference: booking.reference, cardholder: 'Karim Haddad', cardNumber: '4242424242424242', expiry: '08/30', cvc: '123' }).expect(201);
    await idle();
    expect((await bookingRow(booking.id)).cashRequests[0].status).toBe('CANCELLED');
    expect((await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: code }).expect(409)).body.error).toMatch(/already paid/);
    expect((await bookingRow(booking.id)).payments).toHaveLength(1);
  });

  test('only the customer uses their side, only staff the other; a super admin sees and serves every branch', async () => {
    const { booking, as } = await customerWithBooking();
    const { request } = (await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(201)).body;
    const stranger = await f.loggedIn(app, await f.customer());
    await stranger.get(`/api/v1/payments/cash?reference=${booking.reference}`).expect(404);
    await stranger.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: '123456' }).expect(404);
    await as.get('/api/v1/payments/cash-requests').expect(403);
    await as.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(403);
    await asNour.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(403);

    expect((await waiting(asSuper)).some((r) => r.id === request.id)).toBe(true);
    const onlyJounieh = (await asSuper.get(`/api/v1/payments/cash-requests?branchId=${jounieh.id}`).expect(200)).body.requests;
    expect(onlyJounieh.some((r) => r.id === request.id)).toBe(false);
    const code = (await asSuper.post(`/api/v1/payments/cash-requests/${request.id}/code`).expect(201)).body.code;
    await as.post('/api/v1/payments/cash/confirm').send({ reference: booking.reference, cashCode: code }).expect(201);
  });

  test('a booking whose hold has ended can no longer be paid in cash', async () => {
    const { booking, as } = await customerWithBooking({ holdUntil: new Date(Date.now() - 1000) });
    expect((await as.post('/api/v1/payments/cash').send({ reference: booking.reference, branchId: hamra.id }).expect(409)).body.details.code).toBe('HOLD_ENDED');
  });
});
