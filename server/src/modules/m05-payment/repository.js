// M5 Payment: database access. This module's table is payment; rows are never deleted (Appendix B.2).
// A refund is a payment row with type REFUND and a refundStatus of PENDING or COMPLETED.
const prisma = require('../../lib/prisma');

const withStaff = { recordedByStaff: { select: { id: true, fullName: true } } };

// `db` is prisma or the transaction the booking lock runs in (M4 withLockedBooking).
const findByGatewayTxn = (gatewayTxnId, db = prisma) => db.payment.findUnique({ where: { gatewayTxnId } });
const findById = (id, db = prisma) => db.payment.findUnique({ where: { id }, include: withStaff });
const create = (data, db = prisma) => db.payment.create({ data, include: withStaff });
const update = (id, data, db = prisma) => db.payment.update({ where: { id }, data, include: withStaff });

const listForBooking = (bookingId) => prisma.payment.findMany({ where: { bookingId }, include: withStaff, orderBy: [{ paidOn: 'asc' }, { id: 'asc' }] });

// Completed payments and completed refunds of one booking, as Decimal sums.
async function totals(bookingId, db = prisma) {
  const rows = await db.payment.groupBy({
    by: ['type'],
    where: { bookingId, OR: [{ type: 'PAYMENT' }, { type: 'REFUND', refundStatus: 'COMPLETED' }] },
    _sum: { amount: true },
  });
  const sum = (type) => rows.find((r) => r.type === type)?._sum.amount ?? 0;
  return { paid: sum('PAYMENT'), refunded: sum('REFUND') };
}

// totals() for many bookings at once: rows { bookingId, type, _sum: { amount } }.
const totalsByBooking = (bookingIds) =>
  prisma.payment.groupBy({
    by: ['bookingId', 'type'],
    where: { bookingId: { in: bookingIds }, OR: [{ type: 'PAYMENT' }, { type: 'REFUND', refundStatus: 'COMPLETED' }] },
    _sum: { amount: true },
  });

// The payment a refund goes back through (BR-05: same method as the payment).
const latestPayment = (bookingId, db = prisma) =>
  db.payment.findFirst({ where: { bookingId, type: 'PAYMENT' }, orderBy: [{ paidOn: 'desc' }, { id: 'desc' }] });

// Completes a PENDING refund only; returns false when someone else completed it first.
async function completePendingRefund(id, data, db = prisma) {
  const { count } = await db.payment.updateMany({ where: { id, type: 'REFUND', refundStatus: 'PENDING' }, data: { ...data, refundStatus: 'COMPLETED' } });
  return count === 1;
}

const countPendingRefunds = (bookingId, db = prisma) => db.payment.count({ where: { bookingId, type: 'REFUND', refundStatus: 'PENDING' } });

// branch: accounts.branchFilter() (undefined = all, a number = that branch plus the online bookings of its customers,
// { only } = exactly one).
const branchWhere = (branch) =>
  branch === undefined
    ? {}
    : typeof branch === 'number'
      ? { booking: { OR: [{ branchId: branch }, { branchId: null, customer: { branchId: branch } }] } }
      : { booking: { branchId: branch.only } };

const listRefunds = ({ status, branch }) =>
  prisma.payment.findMany({
    where: { type: 'REFUND', ...(status && { refundStatus: status }), ...branchWhere(branch) },
    include: withStaff,
    orderBy: [{ paidOn: 'desc' }, { id: 'desc' }],
    take: 200,
  });

// Money received, for the staff Payments page. A branch also sees the cash taken at its counter (cash at a branch),
// whichever branch the booking belongs to.
function receivedWhere(branch) {
  if (branch === undefined) return {};
  const counter = (branchId) => ({ cashRequest: { is: { branchId } } });
  if (typeof branch === 'number') return { OR: [branchWhere(branch), counter(branch)] };
  return branch.only === null ? branchWhere(branch) : { OR: [branchWhere(branch), counter(branch.only)] };
}

// One page of the matching payments (newest first; id breaks ties so pages never overlap), plus the count and the
// amount of ALL the matching payments, from the same filter.
async function listPayments({ method, branch, page, pageSize }) {
  const where = { type: 'PAYMENT', ...(method && { method }), ...receivedWhere(branch) };
  const [rows, all] = await Promise.all([
    prisma.payment.findMany({
      where,
      include: { ...withStaff, cashRequest: { select: { branchId: true } } },
      orderBy: [{ paidOn: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.payment.aggregate({ where, _count: { _all: true }, _sum: { amount: true } }),
  ]);
  return { rows, count: all._count._all, total: all._sum.amount ?? 0 };
}

// KAN-101: one retry at a time. A failed card refund has no gateway id; the retry marks it before calling the
// gateway, so two administrators clicking at once never send two refunds.
async function claimRefundRetry(id, marker) {
  const { count } = await prisma.payment.updateMany({ where: { id, type: 'REFUND', method: 'CARD', refundStatus: 'PENDING', gatewayTxnId: null }, data: { gatewayTxnId: marker } });
  return count === 1;
}
const findManyByIds = (ids) => prisma.payment.findMany({ where: { id: { in: ids } } });

// ---------- Cash at a branch (table cash_request) ----------

const withCashDetails = { branch: { select: { id: true, name: true, city: true } }, codeIssuedBy: { select: { id: true, fullName: true } } };

const cash = {
  findById: (id) => prisma.cashRequest.findUnique({ where: { id }, include: withCashDetails }),
  waitingFor: (bookingId) => prisma.cashRequest.findFirst({ where: { bookingId, status: 'WAITING' }, include: withCashDetails }),
  create: (data, db) => db.cashRequest.create({ data, include: withCashDetails }),
  // Closes the booking's waiting request (another branch chosen, or the booking stopped waiting); returns the count.
  async cancelWaiting(bookingId, now, db = prisma) {
    const { count } = await db.cashRequest.updateMany({ where: { bookingId, status: 'WAITING' }, data: { status: 'CANCELLED', codeHash: null, closedAt: now } });
    return count;
  },
  // The waiting requests of these bookings, if the booking still waits for payment.
  waitingForBookings: (bookingIds, now) =>
    prisma.cashRequest.findMany({
      where: { status: 'WAITING', bookingId: { in: bookingIds }, booking: { status: 'PENDING', holdUntil: { gt: now } } },
      include: withCashDetails,
    }),
  // A new code for a waiting request; false when it is no longer waiting.
  async setCode(id, data) {
    const { count } = await prisma.cashRequest.updateMany({ where: { id, status: 'WAITING' }, data: { ...data, wrongCodes: 0 } });
    return count === 1;
  },
  // One more wrong code for this code; at `max` the code is wiped (a new one is needed). Returns the count.
  async countWrongCode(id, codeHash, max) {
    await prisma.cashRequest.updateMany({ where: { id, status: 'WAITING', codeHash }, data: { wrongCodes: { increment: 1 } } });
    const row = await prisma.cashRequest.findUnique({ where: { id }, select: { wrongCodes: true } });
    if (row.wrongCodes >= max) await prisma.cashRequest.updateMany({ where: { id, codeHash }, data: { codeHash: null, codeExpiresAt: null } });
    return row.wrongCodes;
  },
  // Marks the request PAID with the code that was checked; false when the code changed or it was paid meanwhile.
  async markPaid(id, codeHash, paymentId, now, db) {
    const { count } = await db.cashRequest.updateMany({ where: { id, status: 'WAITING', codeHash }, data: { status: 'PAID', paymentId, codeHash: null, closedAt: now } });
    return count === 1;
  },
};

module.exports = { claimRefundRetry, findManyByIds, findByGatewayTxn, findById, create, update, listForBooking, totals, totalsByBooking, latestPayment, completePendingRefund, countPendingRefunds, listRefunds, listPayments, cash };
