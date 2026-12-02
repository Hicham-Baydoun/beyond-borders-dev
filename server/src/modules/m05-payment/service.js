// M5 Payment: business rules.
// FR-PAY-01 card checkout on the gateway's page, FR-PAY-02 full payment only, FR-PAY-03 confirm only on a signed
// webhook, FR-PAY-04 office payments (cash, bank transfer), FR-PAY-06 refunds.
// CARD_PAYMENTS=demo: the card form on our own page (payByCard), recorded like a gateway payment, no money taken.
const { Prisma } = require('@prisma/client');
const { cardBrand, cardExpired } = require('@bb/shared');
const env = require('../../config/env');
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');
const gateway = require('../../adapters/paymentGateway');
const demoCards = require('../../adapters/demoCardGateway');
const { Events, emit } = require('../../lib/eventBus');
const { AppError, badRequest, conflict, notFound } = require('../../lib/errors');
const bookings = require('../m04-booking/service');
const accounts = require('../m01-accounts/service');
const repo = require('./repository');

const D = Prisma.Decimal;
const cents = (decimal) => new D(decimal).times(100).toDecimalPlaces(0, D.ROUND_HALF_UP).toNumber();
const dollars = (amountCents) => (amountCents / 100).toFixed(2);
const { formatUsd: usd } = require('../../lib/format');
// Office dates arrive as 'YYYY-MM-DD'; noon UTC stays on the same calendar day at the agency.
const officeDate = (iso) => new Date(`${iso}T12:00:00Z`);
const SYSTEM = { kind: 'SYSTEM', name: 'System' };

const NOT_PAYABLE = {
  CONFIRMED: 'This booking is already paid and confirmed.',
  EXPIRED: 'This booking has expired. Create a new booking.',
  CANCELLED: 'This booking was cancelled, so it cannot be paid.',
  REFUNDED: 'This booking was refunded, so it cannot be paid.',
  COMPLETED: 'This trip is completed, so it cannot be paid.',
};

const MSG = {
  holdEnded: 'This booking has expired. Create a new booking.',
  futureDate: "The date can't be in the future. Enter the day the money changed hands.",
  refundNotFound: 'We could not find this refund. Refresh the list and try again.',
  refundDone: 'This refund is already completed.',
  cardRefund: 'Card refunds are completed by the payment provider. Nothing to record here.',
  notCard: 'Only card refunds are sent again; cash and bank-transfer refunds are recorded by an agent.',
  inProgress: 'The payment provider is still processing this refund. Wait for its answer before trying again.',
  cardExpired: 'This card has expired. Use another card.',
  notDemo: "Card payments are made on the payment provider's secure page. Use the Pay by card button.",
};

const paymentDto = (p) => ({
  id: p.id,
  bookingId: p.bookingId,
  type: p.type,
  method: p.method,
  amount: p.amount.toFixed(2),
  currency: p.currency,
  paidOn: p.paidOn,
  receiptNo: p.receiptNo,
  transactionId: p.gatewayTxnId,
  // Card form payments: only the brand and the last 4 digits were ever kept.
  card: p.cardLast4 ? { brand: p.cardBrand, last4: p.cardLast4 } : null,
  reason: p.reason,
  refundStatus: p.refundStatus,
  recordedBy: p.recordedByStaff?.fullName ?? null,
});

// ---------- For M4 (booking pages, cancellation) ----------

// Completed payments minus completed refunds, as a 2-decimal string. `db`: the caller's transaction.
async function amountPaid(bookingId, db) {
  const { paid, refunded } = await repo.totals(bookingId, db);
  return new D(paid).minus(refunded).toFixed(2);
}

// The same sum from payment DTOs a caller already has (no extra query).
const amountPaidFrom = (rows) =>
  rows.reduce((sum, p) => (p.type === 'PAYMENT' ? sum.plus(p.amount) : p.refundStatus === 'COMPLETED' ? sum.minus(p.amount) : sum), new D(0)).toFixed(2);

// Map(bookingId -> amount paid) for many bookings in one query.
async function amountsPaid(bookingIds) {
  if (!bookingIds.length) return new Map();
  const rows = await repo.totalsByBooking(bookingIds);
  const out = new Map(bookingIds.map((id) => [id, new D(0)]));
  for (const r of rows) out.set(r.bookingId, out.get(r.bookingId)[r.type === 'PAYMENT' ? 'plus' : 'minus'](r._sum.amount ?? 0));
  return new Map([...out].map(([id, v]) => [id, v.toFixed(2)]));
}

const paymentsForBooking = async (bookingId) => (await repo.listForBooking(bookingId)).map(paymentDto);

// FR-PAY-02: the full amount or nothing. Deposits and partial payments are refused.
function assertFullAmount(booking, amount) {
  if (cents(amount) === cents(booking.totalPrice)) return;
  const message = `The amount must be the full total of ${usd(booking.totalPrice)}. Deposits are not accepted.`;
  throw badRequest(message, { amount: [message] });
}

// A booking can be paid while it is PENDING and its hold runs (checked even if the expiry job has not run yet).
function assertPayable(booking) {
  if (booking.status !== 'PENDING') throw conflict(NOT_PAYABLE[booking.status] ?? 'This booking cannot be paid.');
  if (booking.holdUntil <= clock.now()) throw conflict(MSG.holdEnded, { code: 'HOLD_ENDED' });
}

function notInFuture(field, iso) {
  if (iso > agencyToday()) throw badRequest(MSG.futureDate, { [field]: [MSG.futureDate] });
}

// ---------- FR-PAY-01: send the customer to Stripe Checkout ----------

async function startCheckout(customer, reference) {
  const b = await bookings.getBookingForPayment(reference, customer.id);
  const back = (page) => `${env.CLIENT_URL}/payment/${page}?ref=${b.reference}`;
  return checkoutFor(b, { customerEmail: customer.email, successUrl: back('success'), cancelUrl: back('cancelled') });
}

// The Stripe Checkout of one PENDING booking whose hold is running: the customer's own (startCheckout) or a payment
// link's (ENH-06). Confirmation still comes only from the signed webhook (FR-PAY-03).
async function checkoutFor(b, { customerEmail, successUrl, cancelUrl }) {
  if (b.status !== 'PENDING') throw conflict(NOT_PAYABLE[b.status] ?? 'This booking cannot be paid.');
  if (b.holdUntil <= clock.now()) throw conflict('The time to pay for this booking has ended. Create a new booking.', { code: 'HOLD_ENDED' });
  if (!gateway.isConfigured()) {
    throw new AppError(503, 'Card payments are not set up yet. Contact the agency to pay by cash or bank transfer.', { code: 'GATEWAY_OFF' });
  }
  const session = await gateway.createCheckout({
    reference: b.reference,
    amountCents: cents(b.totalPrice), // FR-PAY-02: the full total, never a deposit
    // ENH-05: a promo code line is negative, which Stripe does not accept; the total is then shown as one line.
    lines: bookings.priceLinesOf(b).some((l) => Number(l.amount) < 0) ? [] : bookings.priceLinesOf(b).map((l) => ({ name: l.label, unitAmountCents: cents(l.unitPrice), quantity: l.count })), // ENH-02
    currency: b.currency.toLowerCase(),
    successUrl,
    cancelUrl,
    customerEmail,
  });
  await bookings.setCheckoutSession(b.id, session.id);
  return { url: session.url };
}

// ---------- Card form on our own page (CARD_PAYMENTS=demo) ----------

// What the pay sections show: the card form ('demo') or the button to Stripe Checkout ('stripe').
const paymentOptions = () => ({ card: env.CARD_PAYMENTS });

// The customer pays their own booking with the card form.
async function payByCard(customer, { reference, ...card }) {
  const b = await bookings.getBookingForPayment(reference, customer.id);
  return chargeDemoCard(b, card, { kind: 'CUSTOMER', id: customer.id, name: customer.name });
}

// One PENDING booking whose hold is running, paid in full (FR-PAY-02) by the demo gateway: the card is "charged"
// with the booking row locked, so a booking is never charged twice or charged after its hold ended. The payment is
// recorded like a gateway payment (method CARD, the gateway's id), so refunds go back the same way (BR-05).
// card: { cardholder, cardNumber (digits only), expiry 'MM/YY', cvc }, already checked by cardDetailsSchema.
async function chargeDemoCard(b, card, actor) {
  if (env.CARD_PAYMENTS !== 'demo') throw conflict(MSG.notDemo, { code: 'NOT_DEMO' });
  if (cardExpired(card.expiry, agencyToday())) throw badRequest(MSG.cardExpired, { expiry: [MSG.cardExpired] });
  const outcome = await bookings.withLockedBookingById(b.id, async (tx, booking) => {
    if (booking.status !== 'PENDING') throw conflict(NOT_PAYABLE[booking.status] ?? 'This booking cannot be paid.');
    if (booking.holdUntil <= clock.now()) throw conflict('The time to pay for this booking has ended. Create a new booking.', { code: 'HOLD_ENDED' });
    const charged = demoCards.charge({ cardNumber: card.cardNumber, amountCents: cents(booking.totalPrice) });
    if (charged.status !== 'succeeded') throw new AppError(402, charged.message, { code: 'CARD_DECLINED' });
    const payment = await repo.create(
      {
        bookingId: booking.id,
        type: 'PAYMENT',
        method: 'CARD',
        amount: new D(booking.totalPrice).toFixed(2),
        currency: booking.currency,
        gatewayTxnId: charged.id,
        cardBrand: cardBrand(card.cardNumber),
        cardLast4: card.cardNumber.slice(-4),
        paidOn: clock.now(),
      },
      tx,
    );
    const change = await bookings.changeStatus(tx, booking, 'CONFIRMED');
    return { booking, payment, change };
  });
  bookings.announce(outcome.change, actor);
  emit(Events.PAYMENT_RECEIVED, { actor, bookingId: outcome.booking.id, reference: outcome.booking.reference, paymentId: outcome.payment.id, method: 'CARD' });
  return { payment: paymentDto(outcome.payment), status: 'CONFIRMED' };
}

// ---------- FR-PAY-04: cash and bank-transfer payments recorded by an agent ----------

async function recordOfficePayment(staff, { reference, amount, method, paidOn, receiptNo }) {
  notInFuture('paidOn', paidOn);
  const outcome = await bookings.withLockedBooking(reference, async (tx, booking) => {
    if (!booking) throw notFound(bookings.MSG.bookingNotFound);
    bookings.assertMayChange(booking, staff); // BRN-02: another branch's booking is head office's
    if (booking.status !== 'PENDING') throw conflict(NOT_PAYABLE[booking.status] ?? 'This booking cannot be paid.');
    // Checked even if the expiry job has not run yet (FR-BKG-08).
    if (booking.holdUntil <= clock.now()) throw conflict(MSG.holdEnded, { code: 'HOLD_ENDED' });
    assertFullAmount(booking, amount);
    const payment = await repo.create(
      { bookingId: booking.id, type: 'PAYMENT', method, amount: new D(amount).toFixed(2), currency: booking.currency, receiptNo, recordedByStaffId: staff.id, paidOn: officeDate(paidOn) },
      tx,
    );
    const change = await bookings.changeStatus(tx, booking, 'CONFIRMED');
    return { booking, payment, change };
  });
  bookings.announce(outcome.change, staff);
  emit(Events.PAYMENT_RECEIVED, { actor: staff, bookingId: outcome.booking.id, reference: outcome.booking.reference, paymentId: outcome.payment.id, method });
  return { payment: paymentDto(outcome.payment), status: 'CONFIRMED' };
}

// ---------- FR-PAY-03: the signed webhook ----------

// Returns what happened, for the log and the tests: 'ignored', 'unknown_booking', 'duplicate', 'confirmed', 'late',
// 'refund_completed' or 'refund_failed'.
async function handleWebhook(rawBody, signature) {
  const receivedAt = Date.now(); // NFR-PER-02 timing (see logTiming)
  if (!env.STRIPE_WEBHOOK_SECRET) throw new AppError(503, 'Card payments are not set up.');
  let event;
  try {
    event = gateway.verifyWebhook(rawBody, signature); // the signature is the authentication
  } catch {
    throw badRequest('Invalid webhook signature.');
  }
  if (event.type === 'refund.updated' || event.type === 'charge.refund.updated') return handleRefundUpdate(event.data.object);
  if (event.type !== 'checkout.session.completed') return 'ignored';
  const session = event.data.object;
  if (session.payment_status !== 'paid') return 'ignored'; // declined or unpaid: the booking stays PENDING
  return recordCardPayment({
    receivedAt,
    reference: session.metadata?.bookingReference,
    paymentIntentId: session.payment_intent,
    amountCents: session.amount_total,
    currency: session.currency,
  });
}

// NFR-PER-02 (KAN-71): one log line per card payment with the webhook's arrival and commit times, so the time to
// "Confirmed" can be measured from the server log. Real time (Date.now), not the staging clock: it measures.
function logTiming(reference, result, receivedAt) {
  if (env.NODE_ENV === 'test' || !receivedAt) return;
  const committedAt = Date.now();
  console.log(JSON.stringify({ event: 'payment-timing', reference, result, receivedAt: new Date(receivedAt).toISOString(), committedAt: new Date(committedAt).toISOString(), ms: committedAt - receivedAt }));
}

async function recordCardPayment({ reference, paymentIntentId, amountCents, currency, receivedAt }) {
  const outcome = await bookings.withLockedBooking(reference ?? '', async (tx, booking) => {
    if (!booking) return { result: 'unknown_booking' };
    // Stripe retries webhooks: the same payment intent is recorded once.
    if (await repo.findByGatewayTxn(paymentIntentId, tx)) return { result: 'duplicate' };

    const payment = await repo.create(
      { bookingId: booking.id, type: 'PAYMENT', method: 'CARD', amount: dollars(amountCents), currency: currency.toUpperCase(), gatewayTxnId: paymentIntentId, paidOn: clock.now() },
      tx,
    );
    const fullAmount = amountCents === cents(booking.totalPrice) && currency.toUpperCase() === booking.currency; // FR-PAY-02
    const inTime = booking.status === 'PENDING' && booking.holdUntil > clock.now();
    if (fullAmount && inTime) {
      const change = await bookings.changeStatus(tx, booking, 'CONFIRMED');
      return { result: 'confirmed', booking, payment, changes: [change] };
    }
    // Paid too late (hold ended, or no longer PENDING) or the wrong amount: keep the money's record, refund it.
    const changes = booking.status === 'PENDING' && !inTime ? [await bookings.changeStatus(tx, booking, 'EXPIRED')] : [];
    return { result: 'late', booking, payment, changes, reason: fullAmount ? 'NOT_PENDING' : 'WRONG_AMOUNT' };
  });

  logTiming(reference, outcome.result, receivedAt);
  // After the commit: announcements and the refund call (never inside the transaction; keep the webhook fast).
  for (const change of outcome.changes ?? []) bookings.announce(change);
  if (outcome.result === 'confirmed') {
    emit(Events.PAYMENT_RECEIVED, { bookingId: outcome.booking.id, reference, paymentId: outcome.payment.id, method: 'CARD' });
  }
  if (outcome.result === 'late') await refundLatePayment(outcome, amountCents, currency);
  return outcome.result;
}

// Returning a payment that could not confirm its booking. Such a refund never changes the booking's status (a
// cancelled booking that receives a stray payment stays CANCELLED), wherever it completes.
const AUTOMATIC = 'Automatic refund';
const isAutomatic = (refund) => refund.reason?.startsWith(AUTOMATIC) ?? false;

// A payment that can't confirm its booking is refunded in full, and the admin is told (PAYMENT_LATE, KAN-101 alert).
// The refund row is saved first, so a failed gateway call leaves a PENDING refund an administrator can retry.
async function refundLatePayment({ booking, payment, reason }, amountCents, currency) {
  emit(Events.PAYMENT_LATE, { bookingId: booking.id, reference: booking.reference, paymentId: payment.id, reason, amount: dollars(amountCents), expected: booking.totalPrice.toFixed(2) });
  const refund = await repo.create({
    bookingId: booking.id,
    type: 'REFUND',
    method: 'CARD',
    amount: dollars(amountCents),
    currency: currency.toUpperCase(),
    refundStatus: 'PENDING',
    reason: `${AUTOMATIC}: ${reason === 'WRONG_AMOUNT' ? 'amount did not match the booking total' : 'paid after the booking stopped waiting for payment'}`,
    paidOn: clock.now(),
  });
  await sendCardRefund(refund, payment.gatewayTxnId, booking.reference);
}

// ---------- FR-PAY-06: refunds ----------
// A refund goes back the way the money came in (BR-05). It starts PENDING and becomes COMPLETED only when the
// gateway confirms it (card) or an agent records paying it (cash, bank transfer). When the last pending refund of a
// cancelled booking completes, the booking becomes REFUNDED.

// Called by M4 after a cancellation commits. amount: 2-decimal string above 0. Returns the refund, or null when
// nothing was ever paid.
async function startRefund({ booking, amount, reason, actor }) {
  const original = await repo.latestPayment(booking.id);
  if (!original) return null;
  let refund = await repo.create({
    bookingId: booking.id,
    type: 'REFUND',
    method: original.method,
    amount,
    currency: original.currency,
    cardBrand: original.cardBrand,
    cardLast4: original.cardLast4,
    reason,
    refundStatus: 'PENDING',
    recordedByStaffId: actor?.kind === 'STAFF' ? actor.id : null,
    paidOn: clock.now(),
  });
  emit(Events.REFUND_STARTED, { actor, bookingId: booking.id, reference: booking.reference, paymentId: refund.id, method: refund.method, amount });
  if (original.method !== 'CARD') return paymentDto(refund);

  await sendCardRefund(refund, original.gatewayTxnId, booking.reference);
  return paymentDto(await repo.findById(refund.id));
}

// Sends a PENDING card refund to the gateway. Success: the refund completes (now, or when Stripe's webhook says so).
// Failure: it stays PENDING with no gateway id, which is what makes it retryable (KAN-101); never a second row.
async function sendCardRefund(refund, paymentIntentId, reference) {
  let r;
  try {
    // A demo card payment is refunded by the demo gateway, a Stripe payment by Stripe (BR-05: the way it came in).
    const cardGateway = demoCards.isDemoPayment(paymentIntentId) ? demoCards : gateway;
    r = await cardGateway.refund(paymentIntentId, cents(refund.amount));
  } catch (err) {
    console.error(`Card refund failed for booking ${reference}:`, err.message);
    return refundFailed(refund, reference);
  }
  if (r.status === 'failed' || r.status === 'canceled') return refundFailed(refund, reference, r.id);
  const saved = await repo.update(refund.id, { gatewayTxnId: r.id });
  if (r.status === 'succeeded') await completeRefund(saved, {}, SYSTEM);
}

async function refundFailed(refund, reference, gatewayRefundId = null) {
  if (refund.gatewayTxnId !== null || gatewayRefundId) await repo.update(refund.id, { gatewayTxnId: null });
  emit(Events.REFUND_FAILED, { bookingId: refund.bookingId, reference, paymentId: refund.id, amount: Number(refund.amount).toFixed(2), gatewayRefundId });
}

// KAN-101: an administrator sends a failed card refund again, after the customer fixed their card.
async function retryCardRefund(id, staff) {
  const refund = await repo.findById(id);
  if (!refund || refund.type !== 'REFUND') throw notFound(MSG.refundNotFound);
  if (refund.refundStatus === 'COMPLETED') throw conflict(MSG.refundDone);
  if (refund.method !== 'CARD') throw conflict(MSG.notCard);
  await bookings.assertStaffMayChangeById(refund.bookingId, staff); // BRN-02
  if (!(await repo.claimRefundRetry(id, `retry_${id}_${clock.now().getTime()}`))) throw conflict(MSG.inProgress);
  const [original, summary] = await Promise.all([repo.latestPayment(refund.bookingId), bookings.summariesByIds([refund.bookingId])]);
  const reference = summary.get(refund.bookingId)?.reference ?? null;
  emit(Events.REFUND_RETRIED, { actor: staff, bookingId: refund.bookingId, reference, paymentId: id });
  await sendCardRefund({ ...refund, gatewayTxnId: 'claimed' }, original.gatewayTxnId, reference);
  return paymentDto(await repo.findById(id));
}

// KAN-101: which of these refunds an administrator can retry now (PENDING card refunds whose last try failed).
async function retryableRefunds(ids) {
  if (!ids.length) return new Set();
  const rows = await repo.findManyByIds(ids);
  return new Set(rows.filter((p) => p.type === 'REFUND' && p.method === 'CARD' && p.refundStatus === 'PENDING' && !p.gatewayTxnId).map((p) => p.id));
}

// Marks a pending refund COMPLETED and, if it was the last one, the cancelled booking REFUNDED; one transaction.
// Returns false when it was already completed (a repeated webhook, or two agents at once).
async function completeRefund(refund, data, actor) {
  const outcome = await bookings.withLockedBookingById(refund.bookingId, async (tx, booking) => {
    if (!(await repo.completePendingRefund(refund.id, data, tx))) return { done: false };
    const stillPending = await repo.countPendingRefunds(booking.id, tx);
    const changes = booking.status === 'CANCELLED' && stillPending === 0 && !isAutomatic(refund) ? [await bookings.changeStatus(tx, booking, 'REFUNDED')] : [];
    return { done: true, booking, changes };
  });
  if (!outcome.done) return false;
  for (const change of outcome.changes) bookings.announce(change, actor);
  emit(Events.REFUND_COMPLETED, { actor, bookingId: refund.bookingId, reference: outcome.booking.reference, paymentId: refund.id });
  return true;
}

// Stripe tells us how a card refund ended.
async function handleRefundUpdate(stripeRefund) {
  const row = await repo.findByGatewayTxn(stripeRefund.id);
  if (!row || row.type !== 'REFUND') return 'ignored';
  if (stripeRefund.status === 'succeeded') return (await completeRefund(row, {}, SYSTEM)) ? 'refund_completed' : 'duplicate';
  if (stripeRefund.status === 'failed' || stripeRefund.status === 'canceled') {
    if (row.refundStatus !== 'PENDING') return 'ignored';
    await refundFailed(row, stripeRefund.metadata?.bookingReference ?? null, stripeRefund.id);
    return 'refund_failed';
  }
  return 'ignored';
}

// An agent records paying a cash or bank-transfer refund. The amount can't be changed.
async function completeOfficeRefund(id, { paidOn, receiptNo, amount }, staff) {
  const refund = await repo.findById(id);
  if (!refund || refund.type !== 'REFUND') throw notFound(MSG.refundNotFound);
  if (refund.refundStatus === 'COMPLETED') throw conflict(MSG.refundDone);
  if (refund.method === 'CARD') throw conflict(MSG.cardRefund);
  await bookings.assertStaffMayChangeById(refund.bookingId, staff); // BRN-02
  if (amount !== undefined && cents(amount) !== cents(refund.amount)) {
    const message = `The refund must be ${usd(refund.amount)}, as calculated by the cancellation policy.`;
    throw badRequest(message, { amount: [message] });
  }
  notInFuture('paidOn', paidOn);
  const done = await completeRefund(refund, { receiptNo, paidOn: officeDate(paidOn), recordedByStaffId: staff.id }, staff);
  if (!done) throw conflict(MSG.refundDone);
  return paymentDto(await repo.findById(id));
}

// The agents' to-do list: refunds with their booking reference, customer, trip and branch.
// BRN-02: branch staff see their branch's and online bookings' refunds; a super admin sees all and may filter.
async function listRefunds(user, { status, branchId } = {}) {
  const rows = await repo.listRefunds({ status, branch: accounts.branchFilter(user, branchId) });
  const summaries = await bookings.summariesByIds([...new Set(rows.map((r) => r.bookingId))]);
  return rows.map((r) => ({ ...paymentDto(r), booking: summaries.get(r.bookingId) ?? null }));
}

// The staff Payments page: money received (card, cash, bank transfer), newest first, with the booking it paid.
// method: 'CARD' | 'CASH' | 'BANK_TRANSFER' or undefined for all. BRN-02: branch staff see the payments of the
// bookings they can see (as for refunds) plus the cash taken at their counter; a super admin sees all and may
// pick a branch. Pages of PAYMENTS_PAGE_SIZE; count and total cover every matching payment, not just this page.
const PAYMENTS_PAGE_SIZE = 50;
async function listPayments(user, { method, branchId, page = 1 } = {}) {
  const { rows, count, total } = await repo.listPayments({ method, branch: accounts.branchFilter(user, branchId), page, pageSize: PAYMENTS_PAGE_SIZE });
  const counterIds = [...new Set(rows.map((r) => r.cashRequest?.branchId).filter(Boolean))];
  const [summaries, counters] = await Promise.all([bookings.summariesByIds([...new Set(rows.map((r) => r.bookingId))]), accounts.branchNamesByIds(counterIds)]);
  return {
    payments: rows.map((r) => ({
      ...paymentDto(r),
      booking: summaries.get(r.bookingId) ?? null,
      // Where the money came in: the counter that took the cash, else the booking's branch (null: online).
      branchName: counters.get(r.cashRequest?.branchId) ?? summaries.get(r.bookingId)?.branchName ?? null,
    })),
    count,
    total: new D(total).toFixed(2),
    page,
    pageSize: PAYMENTS_PAGE_SIZE,
  };
}

module.exports = {
  listPayments,
  // For M11's "Cash to collect" alerts (loaded on first use: cashCode.js requires this file).
  cashWaitingByBooking: (bookingIds) => require('./cashCode').waitingByBooking(bookingIds),
  // ENH-06: for M8's listener on payment.link_requested (loaded on first use: paymentLink.js requires this file).
  emailPaymentLink: (payload) => require('./paymentLink').emailLink(payload),
  checkoutFor,
  paymentOptions,
  payByCard,
  chargeDemoCard,
  retryCardRefund,
  retryableRefunds,
  startCheckout,
  handleWebhook,
  recordOfficePayment,
  startRefund,
  completeOfficeRefund,
  listRefunds,
  amountPaid,
  amountPaidFrom,
  amountsPaid,
  paymentsForBooking,
  paymentDto,
  assertPayable,
  assertFullAmount,
  MSG,
};
