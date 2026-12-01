// M10 Reports: database access. M10 has no tables of its own; it only reads, with read-only SQL.
const { Prisma } = require('@prisma/client');
const prisma = require('../../lib/prisma');

// Money taken in and paid back between two agency dates (inclusive), counted in the agency's time zone.
// from / to: 'YYYY-MM-DD'. Pending and expired bookings have no payments, so they are left out naturally.
async function moneyBetween(from, to, timeZone) {
  const [row] = await prisma.$queryRaw`
    SELECT
      COALESCE(SUM(amount) FILTER (WHERE type = 'PAYMENT'), 0)::text AS sales,
      COALESCE(SUM(amount) FILTER (WHERE type = 'REFUND' AND "refundStatus" = 'COMPLETED'), 0)::text AS refunds,
      COUNT(DISTINCT "bookingId") FILTER (WHERE type = 'PAYMENT')::int AS "paidBookings"
    FROM payment
    WHERE ("paidOn" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date BETWEEN ${from}::date AND ${to}::date`;
  return row;
}

// Open departures leaving in the next `days` days, from the agency's today.
async function departuresSoon(today, days) {
  const [row] = await prisma.$queryRaw`
    SELECT COUNT(*)::int AS count FROM departure
    WHERE status = 'OPEN' AND "departureDate" BETWEEN ${today}::date AND ${today}::date + ${days}::int`;
  return row.count;
}

// Which bookings a report covers: undefined = all; { only: id } = one branch; { only: null } = online bookings.
const branchSql = (branch) =>
  branch === undefined ? Prisma.sql`TRUE` : branch.only === null ? Prisma.sql`b."branchId" IS NULL` : Prisma.sql`b."branchId" = ${branch.only}`;

// ENH-04 (KAN-109): the extras part of each booking (0 when it has none). Payments are always the full total
// (FR-PAY-02), so a payment carries its booking's extras.
const extrasJoin = Prisma.sql`LEFT JOIN LATERAL (SELECT COALESCE(SUM(e.amount), 0) AS total FROM booking_extra e WHERE e."bookingId" = b.id) be ON TRUE`;

// A payment's agency calendar day.
const localDay = (tz) => Prisma.sql`(p."paidOn" AT TIME ZONE 'UTC' AT TIME ZONE ${tz})::date`;

// FR-REP-01: one line per day, month or destination. Sales = payments in the period; refunds = refunds completed in
// the period; bookings = distinct bookings paid in the period. groupBy is whitelisted by the route.
function salesLines({ from, to, groupBy, branch, promoCodeId, timeZone }) {
  const key = {
    agent: Prisma.sql`COALESCE(s."fullName", 'Online')`,
    day: Prisma.sql`to_char(${localDay(timeZone)}, 'YYYY-MM-DD')`,
    month: Prisma.sql`to_char(${localDay(timeZone)}, 'YYYY-MM')`,
    destination: Prisma.sql`dest.name`,
  }[groupBy];
  return prisma.$queryRaw`
    SELECT ${key} AS key,
      COUNT(DISTINCT p."bookingId") FILTER (WHERE p.type = 'PAYMENT')::int AS bookings,
      COALESCE(SUM(p.amount) FILTER (WHERE p.type = 'PAYMENT'), 0)::text AS sales,
      COALESCE(SUM(be.total) FILTER (WHERE p.type = 'PAYMENT'), 0)::text AS extras,
      COALESCE(SUM(p.amount) FILTER (WHERE p.type = 'REFUND'), 0)::text AS refunds
    FROM payment p
    JOIN booking b ON b.id = p."bookingId"
    ${extrasJoin}
    LEFT JOIN staff_user s ON s.id = b."createdByStaffId"
    JOIN departure d ON d.id = b."departureId"
    JOIN package pk ON pk.id = d."packageId"
    JOIN destination dest ON dest.id = pk."destinationId"
    WHERE ${localDay(timeZone)} BETWEEN ${from}::date AND ${to}::date
      AND (p.type = 'PAYMENT' OR (p.type = 'REFUND' AND p."refundStatus" = 'COMPLETED'))
      AND ${branchSql(branch)}
      AND ${promoCodeId ? Prisma.sql`b."promoCodeId" = ${promoCodeId}` : Prisma.sql`TRUE`}
    GROUP BY 1, ${groupBy === 'agent' ? Prisma.sql`b."createdByStaffId"` : Prisma.sql`NULL::int`}
    ORDER BY 1`;
}

// FR-REP-02: bookings cancelled in the period (agency days), each with its latest refund (none when nothing was due).
function cancellationLines({ from, to, branch, timeZone }) {
  const day = Prisma.sql`(b."cancelledAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date`;
  return prisma.$queryRaw`
    SELECT b.reference, c."fullName" AS customer, to_char(${day}, 'YYYY-MM-DD') AS "cancelledOn", b."cancelReason" AS reason,
      r.amount::text AS amount, r.method::text AS method, r."refundStatus"::text AS "refundStatus"
    FROM booking b
    JOIN customer c ON c.id = b."customerId"
    LEFT JOIN LATERAL (
      SELECT amount, method, "refundStatus" FROM payment WHERE "bookingId" = b.id AND type = 'REFUND' ORDER BY id DESC LIMIT 1
    ) r ON TRUE
    WHERE b."cancelledAt" IS NOT NULL AND ${day} BETWEEN ${from}::date AND ${to}::date AND ${branchSql(branch)}
    ORDER BY b."cancelledAt", b.reference`;
}

// BRN-04: sales and completed refunds in the period, per booking branch (null = online).
function moneyByBranch({ from, to, branch, timeZone }) {
  return prisma.$queryRaw`
    SELECT b."branchId" AS "branchId",
      COALESCE(SUM(p.amount) FILTER (WHERE p.type = 'PAYMENT'), 0)::text AS sales,
      COALESCE(SUM(be.total) FILTER (WHERE p.type = 'PAYMENT'), 0)::text AS extras,
      COALESCE(SUM(p.amount) FILTER (WHERE p.type = 'REFUND'), 0)::text AS refunds
    FROM payment p JOIN booking b ON b.id = p."bookingId"
    ${extrasJoin}
    WHERE ${localDay(timeZone)} BETWEEN ${from}::date AND ${to}::date
      AND (p.type = 'PAYMENT' OR (p.type = 'REFUND' AND p."refundStatus" = 'COMPLETED'))
      AND ${branchSql(branch)}
    GROUP BY 1`;
}

// BRN-04 trip costs: travelers of bookings confirmed in the period (and not cancelled), per branch and departure.
function travelersByBranchAndDeparture({ from, to, branch, timeZone }) {
  const day = Prisma.sql`(b."confirmedAt" AT TIME ZONE 'UTC' AT TIME ZONE ${timeZone})::date`;
  return prisma.$queryRaw`
    SELECT b."branchId" AS "branchId", b."departureId" AS "departureId", COUNT(t.id)::int AS travelers
    FROM booking b JOIN traveler t ON t."bookingId" = b.id
    WHERE b.status IN ('CONFIRMED', 'COMPLETED') AND b."confirmedAt" IS NOT NULL
      AND ${day} BETWEEN ${from}::date AND ${to}::date AND ${branchSql(branch)}
    GROUP BY 1, 2`;
}

function occupancyLines({ today, from, to, now, branch }) {
  return prisma.$queryRaw`
    SELECT d.id, pk.id AS "packageId", pk.title AS key, to_char(d."departureDate", 'YYYY-MM-DD') AS date,
      d."totalPlaces" AS capacity, d."departureDate" - ${today}::date AS days,
      (SELECT COUNT(t.id)::int FROM booking b JOIN traveler t ON t."bookingId" = b.id
       WHERE b."departureId" = d.id AND ${branchSql(branch)} AND
       (b.status = 'CONFIRMED' OR (b.status = 'PENDING' AND b."holdUntil" > (${now}::timestamptz AT TIME ZONE 'UTC')))) AS taken
    FROM departure d JOIN package pk ON pk.id = d."packageId"
    WHERE d.status = 'OPEN' AND d."departureDate" >= ${today}::date
    AND d."departureDate" BETWEEN ${from}::date AND ${to}::date
    ORDER BY d."departureDate", pk.title, d.id`;
}

module.exports = { occupancyLines, moneyBetween, departuresSoon, salesLines, cancellationLines, moneyByBranch, travelersByBranchAndDeparture, branchSql };
