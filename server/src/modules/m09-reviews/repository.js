// M9 Reviews: database access. This module's table is review (one per booking, rating 1-5 checked by the database).
const prisma = require('../../lib/prisma');

// Null when this booking already has a review (unique bookingId).
async function create(data) {
  try {
    return await prisma.review.create({ data });
  } catch (err) {
    if (err?.code === 'P2002') return null;
    throw err;
  }
}

const findByBooking = (bookingId) => prisma.review.findUnique({ where: { bookingId } });

// Only reviews that are not hidden ever leave this module for visitors (FR-REV-02). One helper, so no query forgets it.
const visible = (bookingIds) => ({ bookingId: { in: bookingIds }, hidden: false });

const listVisible = (bookingIds) => prisma.review.findMany({ where: visible(bookingIds), orderBy: { createdAt: 'desc' }, take: 100 });

async function summary(bookingIds) {
  const r = await prisma.review.aggregate({ where: visible(bookingIds), _avg: { rating: true }, _count: { _all: true } });
  return { average: r._avg.rating, count: r._count._all };
}

const findById = (id) => prisma.review.findUnique({ where: { id } });
const setHidden = (id, hidden) => prisma.review.update({ where: { id }, data: { hidden } });
// ENH-10: the agency's reply (first one or an edit).
// Null when the review was hidden meanwhile (a hidden review is never replied to).
// One transaction: if the read-back fails, the reply is not saved, so the first reply (and its email) can be retried.
function setReply(id, data) {
  return prisma.$transaction(async (tx) => {
    const { count } = await tx.review.updateMany({ where: { id, hidden: false }, data });
    return count === 1 ? tx.review.findUnique({ where: { id } }) : null;
  });
}

// FR-REV-02 moderation list: every review (or only hidden / only visible), newest first.
const listAll = ({ hidden }) =>
  prisma.review.findMany({ where: hidden === undefined ? {} : { hidden }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 500 });

module.exports = { create, findByBooking, findById, setHidden, setReply, listAll, listVisible, summary, visible };
