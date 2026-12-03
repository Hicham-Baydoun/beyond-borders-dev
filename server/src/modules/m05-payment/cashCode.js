// Cash at a branch, confirmed with a one-time code (part of M5).
//
// 1. On their booking page the customer chooses "Cash at a branch" and the branch (an agent's booking is paid at its
//    own branch). A WAITING request is saved, and that branch's staff see it on /agent/cash.
// 2. A staff member of that branch takes the cash and presses "Cash received": the server makes a 6-digit code, shows
//    it to them once and keeps only an HMAC of it. The code works for 10 minutes (never past the hold) and 5 tries.
// 3. They type the code on the customer's screen. The right code records the CASH payment (recorded by the staff
//    member who got the code) and confirms the booking, in one transaction with the booking row locked.
//
// Staff recording cash themselves (POST /payments/office, FR-PAY-04) need no code. The code is never in an event,
// a log or the audit log.
const crypto = require('crypto');
const { Prisma } = require('@prisma/client');
const env = require('../../config/env');
const clock = require('../../lib/clock');
const { Events, emit, on } = require('../../lib/eventBus');
const { badRequest, conflict, forbidden } = require('../../lib/errors');
const accounts = require('../m01-accounts/service');
const bookings = require('../m04-booking/service');
const repo = require('./repository');

const payments = () => require('./service');

const D = Prisma.Decimal;
const CODE_MINUTES = 10;
const MAX_WRONG = 5;

const MSG = {
  chooseBranch: 'Choose the branch where you will pay.',
  ownBranchClosed: 'The branch that made this booking is closed. Pay by card, or call the agency.',
  requestGone: 'This customer is no longer waiting to pay cash. Refresh the list.',
  noRequest: 'Choose the branch where you will pay cash first.',
  noCode: (branch) => `The staff at ${branch} have not taken your cash yet. Once they have, they type the code here.`,
  codeExpired: 'This code has expired. Ask the staff for a new code.',
  tooMany: 'Too many wrong codes. Ask the staff for a new code.',
  codeChanged: 'A new code was made meanwhile. Type the newest code.',
  otherBranch: (branch) => `This customer is paying at ${branch}. Only that branch can take the cash.`,
};

// HMAC with a server key, bound to the request: a database copy alone can't reveal a code.
const hashCode = (requestId, code) => crypto.createHmac('sha256', Buffer.from(env.ENCRYPTION_KEY, 'hex')).update(`cash-code:${requestId}:${code}`).digest('hex');
const sameHash = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const receiptFor = (requestId) => `CASH-${String(requestId).padStart(6, '0')}`;
const customerActor = (customer) => ({ kind: 'CUSTOMER', id: customer.id, name: customer.name });

const codeLive = (r) => Boolean(r.codeHash) && r.codeExpiresAt > clock.now();
const requestDto = (r) => ({
  id: r.id,
  status: r.status,
  branch: r.branch,
  createdAt: r.createdAt,
  // The customer's screen says "the staff have your code" while one is usable; the code itself never leaves here.
  codeReady: codeLive(r),
  codeExpiresAt: codeLive(r) ? r.codeExpiresAt : null,
  codeIssuedBy: codeLive(r) ? (r.codeIssuedBy?.fullName ?? null) : null,
});

// ---------- The customer ----------

// What the cash tab shows: the branches to choose from (only its own for an agent's booking) and the waiting request.
async function forCustomer(customer, reference) {
  const b = await bookings.getBookingForPayment(reference, customer.id);
  const [branches, request] = await Promise.all([accounts.openBranches(), b.status === 'PENDING' ? repo.cash.waitingFor(b.id) : null]);
  return {
    fixedBranchId: b.branchId,
    branches: b.branchId ? branches.filter((x) => x.id === b.branchId) : branches,
    request: request && requestDto(request),
  };
}

// The customer will pay cash at a branch. Choosing again (another branch) replaces the waiting request.
async function request(customer, { reference, branchId }) {
  const b = await bookings.getBookingForPayment(reference, customer.id);
  payments().assertPayable(b);
  if (!b.branchId && !branchId) throw badRequest(MSG.chooseBranch, { branchId: [MSG.chooseBranch] });
  const branch = await accounts.getOpenBranch(b.branchId ?? branchId).catch((err) => {
    throw b.branchId ? conflict(MSG.ownBranchClosed) : err;
  });
  const created = await bookings.withLockedBookingById(b.id, async (tx, booking) => {
    payments().assertPayable(booking);
    await repo.cash.cancelWaiting(booking.id, clock.now(), tx);
    return repo.cash.create({ bookingId: booking.id, branchId: branch.id }, tx);
  });
  // M11 opens a "Cash to collect" alert for that branch's administrators.
  emit(Events.CASH_REQUESTED, {
    actor: customerActor(customer),
    bookingId: b.id,
    reference: b.reference,
    cashRequestId: created.id,
    branchId: branch.id,
    branchName: branch.name,
    amount: new D(b.totalPrice).toFixed(2),
  });
  return requestDto(created);
}

// Back to choosing (another branch, or the card).
async function cancel(customer, reference) {
  const b = await bookings.getBookingForPayment(reference, customer.id);
  const cancelled = (await repo.cash.cancelWaiting(b.id, clock.now())) > 0;
  if (cancelled) emit(Events.CASH_REQUEST_CANCELLED, { actor: customerActor(customer), bookingId: b.id, reference: b.reference });
  return { cancelled };
}

// The staff member types the code on the customer's screen (the customer's session).
async function confirm(customer, { reference, cashCode }) {
  const b = await bookings.getBookingForPayment(reference, customer.id);
  payments().assertPayable(b);
  const r = await repo.cash.waitingFor(b.id);
  if (!r) throw conflict(MSG.noRequest, { code: 'NO_CASH_REQUEST' });
  if (!r.codeHash) throw conflict(MSG.noCode(r.branch.name), { code: 'NO_CODE' });
  if (r.codeExpiresAt <= clock.now()) throw conflict(MSG.codeExpired, { code: 'CODE_EXPIRED' });
  if (!sameHash(hashCode(r.id, cashCode), r.codeHash)) {
    const left = MAX_WRONG - (await repo.cash.countWrongCode(r.id, r.codeHash, MAX_WRONG));
    if (left <= 0) throw conflict(MSG.tooMany, { code: 'CODE_LOCKED' });
    const message = `That code is not right. ${left === 1 ? '1 try' : `${left} tries`} left.`;
    throw badRequest(message, { cashCode: [message] });
  }

  const now = clock.now();
  const outcome = await bookings.withLockedBookingById(b.id, async (tx, booking) => {
    payments().assertPayable(booking);
    const payment = await repo.create(
      {
        bookingId: booking.id,
        type: 'PAYMENT',
        method: 'CASH',
        amount: new D(booking.totalPrice).toFixed(2), // FR-PAY-02: the full total
        currency: booking.currency,
        receiptNo: receiptFor(r.id),
        recordedByStaffId: r.codeIssuedById,
        paidOn: now,
      },
      tx,
    );
    // Only with the code just checked: a newer code, or a second confirm, finds nothing and rolls everything back.
    if (!(await repo.cash.markPaid(r.id, r.codeHash, payment.id, now, tx))) throw conflict(MSG.codeChanged);
    const change = await bookings.changeStatus(tx, booking, 'CONFIRMED');
    return { booking, payment, change };
  });

  // The staff member who got the code took the cash: the payment and the confirmation are theirs.
  const staff = { kind: 'STAFF', id: r.codeIssuedById, name: r.codeIssuedBy?.fullName ?? 'Staff' };
  bookings.announce(outcome.change, staff);
  emit(Events.PAYMENT_RECEIVED, { actor: staff, bookingId: b.id, reference: b.reference, paymentId: outcome.payment.id, method: 'CASH', branchId: r.branchId });
  return { payment: payments().paymentDto(outcome.payment), status: 'CONFIRMED', branch: r.branch.name };
}

// ---------- The branch's staff ----------

// For M11's "Cash to collect" alerts: Map(bookingId -> the waiting request, with the customer's name), for the
// bookings still waiting for payment.
async function waitingByBooking(bookingIds) {
  if (!bookingIds.length) return new Map();
  const rows = await repo.cash.waitingForBookings(bookingIds, clock.now());
  const summaries = await bookings.summariesByIds(rows.map((r) => r.bookingId));
  return new Map(rows.map((r) => [r.bookingId, { ...requestDto(r), customerName: summaries.get(r.bookingId)?.customerName ?? null }]));
}

// A staff member of the request's branch took the cash: a new 6-digit code, returned once and only to them.
async function issueCode(staff, id) {
  const r = await repo.cash.findById(id);
  if (!r || r.status !== 'WAITING') throw conflict(MSG.requestGone);
  const scope = accounts.branchScope(staff);
  if (scope !== null && scope !== r.branchId) throw forbidden(MSG.otherBranch(r.branch.name), { code: 'OTHER_BRANCH' });
  const b = await bookings.getBookingForPaymentById(r.bookingId);
  payments().assertPayable(b);

  const now = clock.now();
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(Math.min(b.holdUntil.getTime(), now.getTime() + CODE_MINUTES * 60_000));
  const saved = await repo.cash.setCode(id, { codeHash: hashCode(id, code), codeExpiresAt: expiresAt, codeIssuedAt: now, codeIssuedById: staff.id });
  if (!saved) throw conflict(MSG.requestGone);
  emit(Events.CASH_CODE_ISSUED, { actor: staff, bookingId: b.id, reference: b.reference, branchId: r.branchId });
  return { code, expiresAt, reference: b.reference, amount: new D(b.totalPrice).toFixed(2) };
}

// A booking that stops waiting for payment (paid another way, cancelled, expired) closes its waiting request.
function listen() {
  on(Events.BOOKING_STATUS_CHANGED, ({ bookingId, from }) => (from === 'PENDING' ? repo.cash.cancelWaiting(bookingId, clock.now()) : null));
}

module.exports = { forCustomer, request, cancel, confirm, waitingByBooking, issueCode, listen, MSG, MAX_WRONG, CODE_MINUTES };
