// ALERT-01 (KAN-101): FR-PAY-02, FR-PAY-03 and FR-PAY-06 say the administrator is alerted when a payment arrives
// too late or with the wrong amount, and when a card refund fails. One listener turns those events into alerts;
// /admin/alerts lists the open ones first, "Mark as handled" records who and when. A refund that completes later
// (after a retry, or Stripe's own answer) closes its alert by itself. Cash at a branch adds "Cash to collect" alerts.
const clock = require('../../lib/clock');
const { formatUsd: usd } = require('../../lib/format');
const prisma = require('../../lib/prisma');
const { Events, emit, on } = require('../../lib/eventBus');
const { conflict, notFound } = require('../../lib/errors');

// Loaded on first use: these modules load this one through the module registry.
const accounts = () => require('../m01-accounts/service');
const bookings = () => require('../m04-booking/service');
const payments = () => require('../m05-payment/service');
const notifications = () => require('../m08-notification/service');

const MSG = {
  notFound: 'We could not find this alert. Refresh the list.',
  handled: 'This alert was already handled.',
};
const SYSTEM_CLOSED = 'System (refund completed)';

const messageFor = (kind, reference) =>
  ({
    WRONG_AMOUNT: `Payment amount does not match booking ${reference}`,
    PAID_LATE: `Payment arrived after booking ${reference} stopped waiting for payment`,
    REFUND_FAILED: `Card refund failed for booking ${reference}`,
  })[kind];

// ---------- Cash at a branch: "Cash to collect" ----------
// A customer who chose to pay cash at a branch opens an alert for that branch's administrators (branchId is the
// counter's branch, not the booking's). From the alert they take the cash and get the code to type on the customer's
// screen. The alert closes by itself: handled by the staff member who took the cash, or by the system when the
// customer chose another branch or way to pay, or the booking stopped waiting for payment.
const closeCash = (bookingId, by) =>
  prisma.adminAlert.updateMany({
    where: { kind: 'CASH_WAITING', bookingId, handledAt: null },
    data: { handledAt: clock.now(), handledById: by.id ?? null, handledByName: by.name },
  });

async function openCash({ bookingId, reference, branchId, branchName, amount }) {
  await closeCash(bookingId, { name: 'System (the customer chose another branch)' });
  return prisma.adminAlert.create({
    data: { kind: 'CASH_WAITING', bookingId, reference, branchId, amount, message: `Customer will pay ${usd(amount)} in cash at ${branchName} for booking ${reference}`, createdAt: clock.now() },
  });
}

// Who closed it when the booking left PENDING: the staff member who took the money (the code, or the booking page),
// else the system.
const closedBy = ({ to, actor }) => {
  if (to === 'CONFIRMED' && actor?.kind === 'STAFF') return { id: actor.id, name: actor.name };
  return { name: to === 'CONFIRMED' ? 'System (paid another way)' : `System (booking ${to.toLowerCase()})` };
};

// One open alert per payment and kind: Stripe retries webhooks, and a refund can fail more than once.
async function raise(kind, { bookingId, paymentId, amount }) {
  const booking = await bookings().alertContext(bookingId);
  if (!booking) return null;
  const open = await prisma.adminAlert.findFirst({ where: { kind, paymentId: paymentId ?? null, handledAt: null } });
  if (open) return open;
  return prisma.adminAlert.create({
    data: { kind, bookingId, reference: booking.reference, branchId: booking.branchId, paymentId: paymentId ?? null, amount: amount ?? null, message: messageFor(kind, booking.reference), createdAt: clock.now() },
  });
}

// A refund that completed closes its "refund failed" alert.
const closeForRefund = (paymentId) =>
  prisma.adminAlert.updateMany({ where: { kind: 'REFUND_FAILED', paymentId, handledAt: null }, data: { handledAt: clock.now(), handledByName: SYSTEM_CLOSED } });

const log = (what) => (err) => console.error(`Alert not saved (${what}):`, err.message);

function listen() {
  on(Events.PAYMENT_LATE, (p) => raise(p.reason === 'WRONG_AMOUNT' ? 'WRONG_AMOUNT' : 'PAID_LATE', p).catch(log('payment.late')));
  on(Events.REFUND_FAILED, (p) => raise('REFUND_FAILED', p).catch(log('refund.failed')));
  on(Events.REFUND_COMPLETED, (p) => closeForRefund(p.paymentId).catch(log('refund.completed')));
  on(Events.CASH_REQUESTED, (p) => openCash(p).catch(log('payment.cash_requested')));
  on(Events.CASH_REQUEST_CANCELLED, (p) => closeCash(p.bookingId, { name: 'System (the customer chose another way to pay)' }).catch(log('payment.cash_cancelled')));
  on(Events.BOOKING_STATUS_CHANGED, (p) => (p.from === 'PENDING' ? closeCash(p.bookingId, closedBy(p)).catch(log('booking.status_changed')) : null));
}

// BRN-02: branch administrators see the alerts of their branch's bookings and of their customers' online bookings; a
// super admin sees all, including those with no booking (the daily email usage).
async function visibleTo(user) {
  const branch = accounts().branchFilter(user);
  if (branch === undefined) return {};
  if (typeof branch !== 'number') return { branchId: branch.only };
  const online = await prisma.adminAlert.findMany({ where: { branchId: null, bookingId: { not: null } }, select: { bookingId: true }, distinct: ['bookingId'] });
  const mine = await bookings().onlineBookingIdsOfBranch(online.map((a) => a.bookingId), branch);
  return { OR: [{ branchId: branch }, { branchId: null, bookingId: { in: mine } }] };
}

// cash: Map(bookingId -> the waiting cash request) for open "Cash to collect" alerts.
const alertDto = (a, retryable, cash = new Map()) => ({
  id: a.id,
  kind: a.kind,
  reference: a.reference,
  paymentId: a.paymentId,
  amount: a.amount === null ? null : a.amount.toFixed(2),
  message: a.message,
  createdAt: a.createdAt,
  handledAt: a.handledAt,
  handledBy: a.handledByName,
  canRetry: a.kind === 'REFUND_FAILED' && !a.handledAt && retryable.has(a.paymentId),
  // { id, branch, customerName, codeReady, codeIssuedBy, codeExpiresAt }: "Cash received" gets the code for it.
  cash: a.kind === 'CASH_WAITING' && !a.handledAt ? (cash.get(a.bookingId) ?? null) : null,
});

// status: 'open' (default) | 'handled' | 'all'. Open alerts oldest first (handle in order); handled newest first.
async function listAlerts(user, { status = 'open' } = {}) {
  const where = { ...(await visibleTo(user)), ...(status === 'open' && { handledAt: null }), ...(status === 'handled' && { handledAt: { not: null } }) };
  const rows = await prisma.adminAlert.findMany({ where, orderBy: status === 'open' ? [{ createdAt: 'asc' }, { id: 'asc' }] : [{ handledAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }], take: 200 });
  const refundIds = rows.filter((a) => a.kind === 'REFUND_FAILED' && !a.handledAt).map((a) => a.paymentId);
  const cashIds = rows.filter((a) => a.kind === 'CASH_WAITING' && !a.handledAt).map((a) => a.bookingId);
  const [retryable, cash] = await Promise.all([payments().retryableRefunds(refundIds), payments().cashWaitingByBooking(cashIds)]);
  return rows.map((a) => alertDto(a, retryable, cash));
}

async function markHandled(id, user) {
  const alert = await prisma.adminAlert.findFirst({ where: { id, ...(await visibleTo(user)) } });
  if (!alert) throw notFound(MSG.notFound);
  const { count } = await prisma.adminAlert.updateMany({ where: { id, handledAt: null }, data: { handledAt: clock.now(), handledById: user.id, handledByName: user.name } });
  if (!count) throw conflict(MSG.handled);
  emit(Events.ALERT_HANDLED, { actor: user, reference: alert.reference, alertId: id, kind: alert.kind });
  return alertDto(await prisma.adminAlert.findUnique({ where: { id } }), new Set());
}

// The staff dashboard's badge: open alerts, and FAILED emails for super admins (the outbox is theirs; branch
// administrators get 0).
async function summary(user) {
  const headOffice = accounts().branchScope(user) === null;
  const [openAlerts, failedEmails] = await Promise.all([
    prisma.adminAlert.count({ where: { ...(await visibleTo(user)), handledAt: null } }),
    headOffice ? notifications().countFailed() : 0,
  ]);
  return { openAlerts, failedEmails };
}

const mailBudgetAlert = (day, count, limit) => prisma.adminAlert.upsert({
  where: { budgetDay: day }, update: {}, create: { kind: 'MAIL_BUDGET', budgetDay: day,
    message: 'Daily mail usage reached ' + count + ' of ' + limit + '. Check the outbox.', createdAt: clock.now() },
});
module.exports = { mailBudgetAlert, listen, raise, listAlerts, markHandled, summary, MSG };
