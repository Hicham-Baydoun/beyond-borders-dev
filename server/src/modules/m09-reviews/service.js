// M9 Reviews: business rules. Other modules call these functions, never the repository.
// FR-REV-01: a customer rates each of their Completed bookings once, 1 to 5 stars, with an optional comment of up to
// 1,000 characters. Visitors see visible reviews (first name and last initial) and the average on the trip page.
const clock = require('../../lib/clock');
const { Events, emit } = require('../../lib/eventBus');
const { conflict, notFound } = require('../../lib/errors');
const accounts = require('../m01-accounts/service');
const bookings = require('../m04-booking/service');
const repo = require('./repository');

const MSG = {
  notCompleted: 'You can review a trip after it is completed.',
  already: 'You have already reviewed this trip.',
  notFound: 'This review does not exist.',
  replyHidden: 'This review is hidden, so it cannot be replied to. Show it again first if the reply should be public.',
};

// "Rana K." (TC-REV-01-01): never the full name of a customer on a public page.
const publicName = (fullName) => {
  if (fullName === 'Deleted customer') return 'Former customer';
  const [first, ...rest] = String(fullName ?? '').trim().split(/\s+/);
  const last = rest.at(-1);
  return last ? `${first} ${last[0].toUpperCase()}.` : first || 'Traveler';
};

// ENH-10: the reply travels with the review; a hidden review (and so its reply) never reaches visitors.
const reviewDto = (r) => ({ id: r.id, rating: r.rating, comment: r.comment, createdAt: r.createdAt, reply: r.reply ?? null, repliedAt: r.repliedAt ?? null });

async function create(customer, { reference, rating, comment }) {
  const b = await bookings.findForReview(reference, customer); // 404 if it isn't theirs
  if (b.status !== 'COMPLETED') throw conflict(MSG.notCompleted);
  const review = await repo.create({ bookingId: b.id, rating, comment: comment ?? null, createdAt: clock.now() });
  if (!review) throw conflict(MSG.already);
  emit(Events.REVIEW_ADDED, { actor: { kind: 'CUSTOMER', id: customer.id, name: customer.name }, reference: b.reference, bookingId: b.id, reviewId: review.id, rating });
  return reviewDto(review);
}

// The customer's own review of a booking (or null), and whether they can still write one.
async function forBooking(reference, customer) {
  const b = await bookings.findForReview(reference, customer);
  const review = await repo.findByBooking(b.id);
  return { review: review ? reviewDto(review) : null, canReview: b.status === 'COMPLETED' && !review };
}

// FR-SRC-03: average (1 decimal) and count of visible reviews of a package.
async function summaryFor(packageId) {
  const ids = await bookings.bookingIdsForPackage(packageId);
  if (!ids.length) return { averageRating: null, reviewCount: 0 };
  const { average, count } = await repo.summary(ids);
  return { averageRating: count ? Math.round(average * 10) / 10 : null, reviewCount: count };
}

// Public list for the trip page: visible reviews, newest first, with a short name.
async function listForPackage(packageId) {
  const ids = await bookings.bookingIdsForPackage(packageId);
  if (!ids.length) return [];
  const rows = await repo.listVisible(ids);
  const { ctx, names } = await contextOf(rows);
  return rows.map((r) => ({ ...reviewDto(r), author: publicName(names.get(ctx.get(r.bookingId)?.customerId)?.fullName) }));
}

// Each review's booking (reference, owner, trip) and its customer, in two queries for the whole list.
async function contextOf(rows) {
  const ctx = await bookings.reviewContextOf(rows.map((r) => r.bookingId));
  const names = await accounts.customersByIds([...new Set([...ctx.values()].map((c) => c.customerId))]);
  return { ctx, names };
}

// FR-REV-02: the moderation list, with the full customer name and booking reference (staff only).
async function listForModeration({ hidden }) {
  const rows = await repo.listAll({ hidden: hidden === undefined ? undefined : hidden === 'true' });
  const { ctx, names } = await contextOf(rows);
  return rows.map((r) => {
    const c = ctx.get(r.bookingId);
    return { ...reviewDto(r), hidden: r.hidden, reference: c?.reference, packageId: c?.packageId, packageTitle: c?.packageTitle, customerName: names.get(c?.customerId)?.fullName ?? null };
  });
}

// FR-REV-02: hide (or show again) a review. Never deleted; hidden reviews leave the public list and the average.
async function setHidden(id, hidden, staff) {
  const review = await repo.findById(id);
  if (!review) throw notFound(MSG.notFound);
  if (review.hidden === hidden) return { ...reviewDto(review), hidden };
  const saved = await repo.setHidden(id, hidden);
  const [c] = (await bookings.reviewContextOf([review.bookingId])).values();
  emit(hidden ? Events.REVIEW_HIDDEN : Events.REVIEW_SHOWN, {
    actor: { kind: 'STAFF', id: staff.id, name: staff.name, role: staff.role },
    reference: c?.reference,
    reviewId: id,
    rating: review.rating,
  });
  return { ...reviewDto(saved), hidden: saved.hidden };
}

// ENH-10 (KAN-115): the agency replies, or edits its reply. Refused on a hidden review. The first reply emails the
// customer (M8, once per review); an edit is only recorded in the audit log.
async function reply(id, text, staff) {
  const review = await repo.findById(id);
  if (!review) throw notFound(MSG.notFound);
  if (review.hidden) throw conflict(MSG.replyHidden);
  const first = review.reply == null;
  // The booking context first: if it fails, nothing is saved and the first reply can be retried (and emailed).
  const [c] = (await bookings.reviewContextOf([review.bookingId])).values();
  // Only while the review is still visible (another administrator may have hidden it a moment ago).
  const saved = await repo.setReply(id, { reply: text, repliedAt: clock.now(), repliedByStaffId: staff.id });
  if (!saved) throw conflict(MSG.replyHidden);
  emit(first ? Events.REVIEW_REPLIED : Events.REVIEW_REPLY_EDITED, {
    actor: { kind: 'STAFF', id: staff.id, name: staff.name, role: staff.role },
    reference: c?.reference,
    bookingId: review.bookingId,
    reviewId: id,
    packageId: c?.packageId,
  });
  return { ...reviewDto(saved), hidden: saved.hidden, first };
}

// For M8: the reply to put in the email (null when the review is gone).
const replyOf = async (id) => {
  const r = await repo.findById(id);
  return r ? { reply: r.reply } : null;
};

// For M8 (ENH-09): no review request or reminder once the booking has a review.
const hasReview = async (bookingId) => Boolean(await repo.findByBooking(bookingId));

module.exports = { hasReview, replyOf, reply, create, forBooking, summaryFor, listForPackage, listForModeration, setHidden, publicName, MSG };
