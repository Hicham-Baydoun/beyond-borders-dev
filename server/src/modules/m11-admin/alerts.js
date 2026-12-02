// ALERT-01 (KAN-101): FR-PAY-02, FR-PAY-03 and FR-PAY-06 say the administrator is alerted when a payment arrives
// too late or with the wrong amount, and when a card refund fails. One listener turns those events into alerts;
// /admin/alerts lists the open ones first, "Mark as handled" records who and when. A refund that completes later
// (after a retry, or Stripe's own answer) closes its alert by itself.
const clock = require('../../lib/clock');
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

const alertDto = (a, retryable) => ({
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
});

// status: 'open' (default) | 'handled' | 'all'. Open alerts oldest first (handle in order); handled newest first.
async function listAlerts(user, { status = 'open' } = {}) {
  const where = { ...(await visibleTo(user)), ...(status === 'open' && { handledAt: null }), ...(status === 'handled' && { handledAt: { not: null } }) };
  const rows = await prisma.adminAlert.findMany({ where, orderBy: status === 'open' ? [{ createdAt: 'asc' }, { id: 'asc' }] : [{ handledAt: { sort: 'asc', nulls: 'first' } }, { createdAt: 'desc' }], take: 200 });
  const refundIds = rows.filter((a) => a.kind === 'REFUND_FAILED' && !a.handledAt).map((a) => a.paymentId);
  const retryable = await payments().retryableRefunds(refundIds);
  return rows.map((a) => alertDto(a, retryable));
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
