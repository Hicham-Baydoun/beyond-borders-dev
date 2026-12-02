// M4 Booking: database access. This module's tables are booking and traveler.
// It also reads (never writes) the departure row, to lock it while places are counted (FR-BKG-03, SRS Table 11).
const prisma = require('../../lib/prisma');

// FR-SRC-04: places left = total places - travelers on CONFIRMED bookings and on PENDING bookings whose hold
// has not ended. A hold that has run out frees its places at once, even before the expiry job marks it EXPIRED.
// One grouped query for any number of departures. `db` is prisma or a transaction.
// Prisma stores DateTime as UTC in "timestamp without time zone" columns, so `now` is turned into UTC wall
// time before comparing; otherwise a database whose session time zone isn't UTC shifts every hold.
// ENH-01 (KAN-106): places held by a waiting-list offer that has not expired count as taken too, except for the
// customer they are held for (opts.exceptCustomerId), who is booking them.
async function placesLeft(ids, now, db = prisma, { exceptCustomerId = null } = {}) {
  if (!ids.length) return new Map();
  const rows = await db.$queryRaw`
    SELECT d.id, (d."totalPlaces" - COALESCE(t.taken, 0) - COALESCE(w.held, 0))::int AS "left"
    FROM departure d
    LEFT JOIN (
      SELECT b."departureId", COUNT(tr.id)::int AS taken
      FROM booking b JOIN traveler tr ON tr."bookingId" = b.id
      WHERE b."departureId" = ANY(${ids}::int[])
        AND (b.status = 'CONFIRMED' OR (b.status = 'PENDING' AND b."holdUntil" > (${now}::timestamptz AT TIME ZONE 'UTC')))
      GROUP BY b."departureId"
    ) t ON t."departureId" = d.id
    LEFT JOIN (
      SELECT "departureId", SUM(travelers)::int AS held
      FROM waitlist_entry
      WHERE "departureId" = ANY(${ids}::int[]) AND status = 'OFFERED'
        AND "offerExpiresAt" > (${now}::timestamptz AT TIME ZONE 'UTC')
        AND "customerId" <> ${exceptCustomerId ?? 0}
      GROUP BY "departureId"
    ) w ON w."departureId" = d.id
    WHERE d.id = ANY(${ids}::int[])`;
  return new Map(rows.map((r) => [r.id, r.left]));
}

// FR-BKG-03 step 1: the row lock. A second booking for the same departure waits here until the first commits.
async function lockDeparture(tx, id) {
  const [row] = await tx.$queryRaw`SELECT id FROM departure WHERE id = ${id} FOR UPDATE`;
  return row ?? null;
}

// extras (ENH-04): the chosen extras with their frozen prices.
const createBooking = (tx, data, travelers, extras = []) =>
  tx.booking.create({
    data: { ...data, travelers: { create: travelers }, extras: { create: extras } },
    include: { travelers: true, extras: true, promoCode: { select: { code: true } } },
  });

// "Created by" on agent bookings (FR-BKG-07) reads the staff member's name.
// customer.branchId: who on the staff may see an online booking (the customer's branch).
const detailInclude = { travelers: { orderBy: { id: 'asc' } }, extras: { orderBy: { id: 'asc' } }, promoCode: { select: { code: true } }, createdByStaff: { select: { id: true, fullName: true } }, branch: { select: { id: true, name: true } }, customer: { select: { branchId: true } } };
const findByReference = (reference) => prisma.booking.findUnique({ where: { reference }, include: detailInclude });
// M6's invoice layout: exactly the columns it asks for (select).
const selectById = (id, select) => prisma.booking.findUnique({ where: { id }, select });
const findById = (id) => prisma.booking.findUnique({ where: { id }, include: detailInclude });

// FR-NOT-04: CONFIRMED bookings whose departure is on this calendar day ('YYYY-MM-DD').
const listConfirmedDepartingOn = (date) =>
  prisma.booking.findMany({ where: { status: 'CONFIRMED', departure: { departureDate: new Date(`${date}T00:00:00Z`) } }, select: { id: true, reference: true } });

// Locks one booking for a status change made together with another write (M5 payment, a cancellation).
// The branch comes along so the branch rule (BRN-01) can be checked on the locked row itself.
const lockInclude = { travelers: { orderBy: { id: 'asc' } }, extras: { orderBy: { id: 'asc' } }, promoCode: { select: { code: true } }, branch: { select: { id: true, name: true } }, customer: { select: { branchId: true } } };
async function lockByReference(tx, reference) {
  const [row] = await tx.$queryRaw`SELECT id FROM booking WHERE reference = ${reference} FOR UPDATE`;
  return row ? tx.booking.findUnique({ where: { id: row.id }, include: lockInclude }) : null;
}
async function lockById(tx, id) {
  const [row] = await tx.$queryRaw`SELECT id FROM booking WHERE id = ${id} FOR UPDATE`;
  return row ? tx.booking.findUnique({ where: { id }, include: lockInclude }) : null;
}

// ---------- Lists ----------

const listInclude = { _count: { select: { travelers: true } }, createdByStaff: { select: { fullName: true } }, branch: { select: { id: true, name: true } } };

// FR-BKG-05 / FR-CUS-03: every status, newest first.
const listByCustomer = (customerId) => prisma.booking.findMany({ where: { customerId }, include: listInclude, orderBy: { createdAt: 'desc' } });

// Staff list: optional status, reference and customers; newest first.
// branch: accounts.branchFilter(). undefined = every branch; a number = that branch plus the online bookings of its
// customers (BRN-01, branch staff); { only: id | null } = exactly that branch, or only online bookings (a super
// admin's filter).
const branchWhere = (branch) =>
  branch === undefined ? {} : typeof branch === 'number' ? { OR: [{ branchId: branch }, { branchId: null, customer: { branchId: branch } }] } : { branchId: branch.only };

function listForStaff({ status, reference, customerIds, customerId, branch, take = 100 }) {
  const who = [];
  if (reference) who.push({ reference });
  if (customerIds) who.push({ customerId: { in: customerIds } });
  const scope = branchWhere(branch);
  return prisma.booking.findMany({
    where: { AND: [{ ...(status && { status }), ...(customerId && { customerId }), ...(who.length && { OR: who }) }, scope] },
    include: listInclude,
    orderBy: { createdAt: 'desc' },
    take,
  });
}

const findManyByIds = (ids) =>
  prisma.booking.findMany({
    where: { id: { in: ids } },
    select: { id: true, reference: true, status: true, customerId: true, departureId: true, branchId: true, totalPrice: true, currency: true, holdUntil: true, branch: { select: { name: true } } },
  });

async function countByCustomer(ids) {
  if (!ids.length) return new Map();
  const rows = await prisma.booking.groupBy({ by: ['customerId'], where: { customerId: { in: ids } }, _count: { _all: true } });
  return new Map(rows.map((r) => [r.customerId, r._count._all]));
}

// FR-BKG-05: new details for the booking's own travelers (ids already checked by the service).
async function updateTravelers(tx, bookingId, rows) {
  for (const { id, ...data } of rows) await tx.traveler.updateMany({ where: { id, bookingId }, data });
}

// FR-CAT-05: the bookings an agency cancellation affects.
const listActiveOnDeparture = (departureId) =>
  prisma.booking.findMany({ where: { departureId, status: { in: ['PENDING', 'CONFIRMED'] } }, include: listInclude, orderBy: { createdAt: 'asc' } });

// FR-REV-01/02: the bookings of a package (its reviews hang off them), and each reviewed booking's owner and trip.
const idsForPackage = async (packageId) =>
  (await prisma.booking.findMany({ where: { departure: { packageId } }, select: { id: true } })).map((b) => b.id);
const forReviews = (ids) =>
  prisma.booking.findMany({ where: { id: { in: ids } }, select: { id: true, reference: true, customerId: true, departure: { select: { package: { select: { id: true, title: true } } } } } });

// FR-SRC-02 popularity: CONFIRMED or COMPLETED bookings confirmed since `since`, per package.
async function popularityByPackage(packageIds, since) {
  if (!packageIds.length) return new Map();
  const rows = await prisma.$queryRaw`
    SELECT d."packageId" AS id, COUNT(*)::int AS n
    FROM booking b JOIN departure d ON d.id = b."departureId"
    WHERE d."packageId" = ANY(${packageIds}::int[]) AND b.status IN ('CONFIRMED', 'COMPLETED')
      AND b."confirmedAt" >= (${since}::timestamptz AT TIME ZONE 'UTC')
    GROUP BY d."packageId"`;
  return new Map(rows.map((r) => [r.id, r.n]));
}

// ---------- Timed jobs (M12) ----------
// Same rule as changeStatus(): only rows still in the expected status change. RETURNING gives one audit entry per row.

// FR-BKG-08: PENDING bookings whose hold has ended become EXPIRED (their places were already free, see placesLeft).
const expireDueHolds = (now) => prisma.$queryRaw`
  UPDATE booking SET status = 'EXPIRED', "updatedAt" = (${now}::timestamptz AT TIME ZONE 'UTC')
  WHERE status = 'PENDING' AND "holdUntil" <= (${now}::timestamptz AT TIME ZONE 'UTC')
  RETURNING id, reference`;

// FR-BKG-09: CONFIRMED bookings whose return date is before today become COMPLETED.
const completeFinished = (today, now) => prisma.$queryRaw`
  UPDATE booking b SET status = 'COMPLETED', "updatedAt" = (${now}::timestamptz AT TIME ZONE 'UTC')
  FROM departure d
  WHERE b."departureId" = d.id AND b.status = 'CONFIRMED' AND d."returnDate" < ${today}::date
  RETURNING b.id, b.reference`;

// FR-BKG-10: the only write to booking.status. It changes the row only if it still has the status we read,
// so two changes at the same moment can't both win. Returns true when the row changed.
async function changeStatus(tx, id, from, to, extra = {}) {
  const { count } = await tx.booking.updateMany({ where: { id, status: from }, data: { status: to, ...extra } });
  return count === 1;
}

// ENH-03: the rooming list. CONFIRMED and COMPLETED bookings only (cancelled and expired ones never appear).
// branch: accounts.branchFilter() (branch staff list their own bookings only).
const listForRooming = (departureId, branch) =>
  prisma.booking.findMany({
    where: { departureId, status: { in: ['CONFIRMED', 'COMPLETED'] }, ...branchWhere(branch) },
    select: { reference: true, customerId: true, travelers: { orderBy: [{ roomNo: 'asc' }, { id: 'asc' }] } },
    orderBy: { reference: 'asc' },
  });

// ENH-05: a promo code's uses: bookings that were paid, or are held and not yet expired. A hold that ran out or a
// booking cancelled before payment gives its use back. `db`: the booking transaction (after the code's lock).
async function promoUses(promoCodeId, customerId, now, db = prisma) {
  const [row] = await db.$queryRaw`
    SELECT COUNT(*)::int AS total, COUNT(*) FILTER (WHERE "customerId" = ${customerId ?? 0})::int AS mine
    FROM booking
    WHERE "promoCodeId" = ${promoCodeId}
      AND ("confirmedAt" IS NOT NULL OR (status = 'PENDING' AND "holdUntil" > (${now}::timestamptz AT TIME ZONE 'UTC')))`;
  return row;
}

// ENH-05: per code, its uses, paid bookings, their revenue (confirmed or completed) and the amount it saved.
const promoStats = (ids, now) => prisma.$queryRaw`
  SELECT "promoCodeId" AS id,
    COUNT(*) FILTER (WHERE "confirmedAt" IS NOT NULL OR (status = 'PENDING' AND "holdUntil" > (${now}::timestamptz AT TIME ZONE 'UTC')))::int AS uses,
    COUNT(*) FILTER (WHERE "confirmedAt" IS NOT NULL)::int AS "paidBookings",
    COALESCE(SUM("totalPrice") FILTER (WHERE status IN ('CONFIRMED', 'COMPLETED')), 0)::text AS revenue,
    COALESCE(SUM("promoDiscount") FILTER (WHERE status IN ('CONFIRMED', 'COMPLETED')), 0)::text AS saved
  FROM booking WHERE "promoCodeId" = ANY(${ids}::int[])
  GROUP BY 1`;

// ---------- ENH-01 (KAN-106): waiting list ----------

// Null when the customer already has an active entry on this departure (partial unique index).
async function createWaitlistEntry(data) {
  try {
    return await prisma.waitlistEntry.create({ data });
  } catch (err) {
    if (err?.code === 'P2002') return null;
    throw err;
  }
}
const findWaitlistEntry = (id) => prisma.waitlistEntry.findUnique({ where: { id } });
// A status change applies only while the entry still has the status it was read with. True when it changed.
async function moveWaitlistEntry(id, from, data, db = prisma) {
  const { count } = await db.waitlistEntry.updateMany({ where: { id, status: { in: [].concat(from) } }, data });
  return count === 1;
}
// Departures that still have someone WAITING (reconciled by the M12 job).
const departuresWithWaiting = async () =>
  (await prisma.waitlistEntry.findMany({ where: { status: 'WAITING' }, distinct: ['departureId'], select: { departureId: true } })).map((r) => r.departureId);
// 1 = next in line: WAITING entries of the departure created before (or with a smaller id at the same time).
const waitlistPosition = async (e) =>
  1 + (await prisma.waitlistEntry.count({ where: { departureId: e.departureId, status: 'WAITING', OR: [{ createdAt: { lt: e.createdAt } }, { createdAt: e.createdAt, id: { lt: e.id } }] } }));
const waitingEntries = (departureId, db = prisma) => db.waitlistEntry.findMany({ where: { departureId, status: 'WAITING' }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
const waitlistForCustomer = (customerId) =>
  prisma.waitlistEntry.findMany({ where: { customerId, status: { in: ['WAITING', 'OFFERED'] } }, orderBy: [{ createdAt: 'desc' }] });
const waitlistForDeparture = (departureId) =>
  prisma.waitlistEntry.findMany({ where: { departureId }, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
// The offer this customer holds on this departure becomes BOOKED (inside the booking transaction).
const markWaitlistBooked = (tx, departureId, customerId, bookingId, now) =>
  tx.waitlistEntry.updateMany({ where: { departureId, customerId, status: 'OFFERED', offerExpiresAt: { gt: now } }, data: { status: 'BOOKED', bookingId } });
// M12: offers whose time ran out. Returns the rows changed.
const expireWaitlistOffers = (now) => prisma.$queryRaw`
  UPDATE waitlist_entry SET status = 'EXPIRED', "updatedAt" = (${now}::timestamptz AT TIME ZONE 'UTC')
  WHERE status = 'OFFERED' AND "offerExpiresAt" <= (${now}::timestamptz AT TIME ZONE 'UTC')
  RETURNING id, "departureId"`;

// ENH-02: an agent's traveler change moved someone to another price category, so the total follows.
// promoDiscount: given when the change capped a fixed promo discount at the new trip amount.
const setTotalPrice = (tx, id, totalPrice, promoDiscount) =>
  tx.booking.update({ where: { id }, data: { totalPrice, ...(promoDiscount !== undefined && { promoDiscount }) } });

// ENH-06: pay-by-link tracking and the agent's hold extension.
const updateBooking = (id, data) => prisma.booking.update({ where: { id }, data });
// ENH-06: a later hold, only while the booking is still PENDING with its hold running (inside the departure lock).
// Returns 'extended', 'already' (held at least that long: nothing changes) or null (the hold has ended).
async function extendHoldIfActive(tx, id, now, until) {
  const { count } = await tx.booking.updateMany({ where: { id, status: 'PENDING', holdUntil: { gt: now, lt: until } }, data: { holdUntil: until } });
  if (count === 1) return 'extended';
  return (await tx.booking.count({ where: { id, status: 'PENDING', holdUntil: { gte: until } } })) === 1 ? 'already' : null;
}

const setCheckoutSession = (id, checkoutSessionId) => prisma.booking.update({ where: { id }, data: { checkoutSessionId } });

module.exports = {
  placesLeft,
  lockDeparture,
  createBooking,
  findByReference,
  selectById,
  lockByReference,
  lockById,
  listByCustomer,
  listForStaff,
  findManyByIds,
  popularityByPackage,
  idsForPackage,
  forReviews,
  listActiveOnDeparture,
  findById,
  listConfirmedDepartingOn,
  countByCustomer,
  updateTravelers,
  expireDueHolds,
  completeFinished,
  changeStatus,
  setCheckoutSession,
  setTotalPrice,
  updateBooking,
  extendHoldIfActive,
  listForRooming,
  onlineBookingIdsOfBranch: (ids, branchId) =>
    prisma.booking.findMany({ where: { id: { in: ids }, branchId: null, customer: { branchId } }, select: { id: true } }).then((rows) => rows.map((r) => r.id)),
  createWaitlistEntry,
  findWaitlistEntry,
  moveWaitlistEntry,
  departuresWithWaiting,
  waitlistPosition,
  waitingEntries,
  waitlistForCustomer,
  waitlistForDeparture,
  markWaitlistBooked,
  expireWaitlistOffers,
  promoUses,
  promoStats,
};
