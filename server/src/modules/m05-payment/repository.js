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

// branch: accounts.branchFilter() (undefined = all, a number = that branch plus online, { only } = exactly one).
const branchWhere = (branch) =>
  branch === undefined ? {} : typeof branch === 'number' ? { booking: { OR: [{ branchId: branch }, { branchId: null }] } } : { booking: { branchId: branch.only } };

const listRefunds = ({ status, branch }) =>
  prisma.payment.findMany({
    where: { type: 'REFUND', ...(status && { refundStatus: status }), ...branchWhere(branch) },
    include: withStaff,
    orderBy: [{ paidOn: 'desc' }, { id: 'desc' }],
    take: 200,
  });

// KAN-101: one retry at a time. A failed card refund has no gateway id; the retry marks it before calling the
// gateway, so two administrators clicking at once never send two refunds.
async function claimRefundRetry(id, marker) {
  const { count } = await prisma.payment.updateMany({ where: { id, type: 'REFUND', method: 'CARD', refundStatus: 'PENDING', gatewayTxnId: null }, data: { gatewayTxnId: marker } });
  return count === 1;
}
const findManyByIds = (ids) => prisma.payment.findMany({ where: { id: { in: ids } } });

module.exports = { claimRefundRetry, findManyByIds, findByGatewayTxn, findById, create, update, listForBooking, totals, totalsByBooking, latestPayment, completePendingRefund, countPendingRefunds, listRefunds };
