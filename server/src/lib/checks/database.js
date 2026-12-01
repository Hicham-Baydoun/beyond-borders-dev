// Database checks: is the data consistent with the business rules? Run: npm run check:db
//
// Every query runs inside ONE READ ONLY transaction: the checks can never change data, so they are safe
// to run against the shared or production database at any time.
//
// Levels: 'error'   = the data breaks a rule (money, places, statuses, security); look at it now.
//         'warning' = something is late or unusual (a timed job not running, emails failing).
// Each result lists up to `sampleLimit` offending rows (booking references, ids), never personal data.
const fs = require('fs');
const path = require('path');
const { Prisma } = require('@prisma/client');
const { decrypt } = require('../crypto');
const { localTime } = require('../agencyTime');

const MIGRATIONS_DIR = path.join(__dirname, '../../../prisma/migrations');
const REFERENCE = /^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/;
const BCRYPT = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
const PASSPORT_SAMPLE = 200; // newest travelers whose passport is decrypted to prove the key works

// JSON-friendly rows: Decimal and BigInt as strings/numbers, dates as ISO.
const plain = (row) =>
  Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k,
      v instanceof Prisma.Decimal ? v.toFixed(2) : typeof v === 'bigint' ? Number(v) : v instanceof Date ? v.toISOString() : v,
    ]),
  );

// The SQL-side 'now' and 'today', from the staging clock (timestamps are stored as UTC without a zone).
const ts = (date) => Prisma.sql`(${date.toISOString()}::timestamptz AT TIME ZONE 'UTC')`;

function defineChecks({ now, today }) {
  const NOW = ts(now);
  const MINUTES_AGO = (m) => ts(new Date(now.getTime() - m * 60_000));

  // Money per booking: completed payments, completed refunds, pending refunds.
  const money = Prisma.sql`
    WITH m AS (
      SELECT b.id, b.reference, b.status, b."totalPrice",
        COALESCE(SUM(p.amount) FILTER (WHERE p.type = 'PAYMENT'), 0) AS paid,
        COALESCE(SUM(p.amount) FILTER (WHERE p.type = 'REFUND' AND p."refundStatus" = 'COMPLETED'), 0) AS refunded,
        COALESCE(SUM(p.amount) FILTER (WHERE p.type = 'REFUND' AND p."refundStatus" = 'PENDING'), 0) AS "pendingRefunds",
        COUNT(p.id) FILTER (WHERE p.type = 'REFUND' AND COALESCE(p.reason, '') NOT LIKE 'Automatic refund:%')::int AS "policyRefunds"
      FROM booking b LEFT JOIN payment p ON p."bookingId" = b.id
      GROUP BY b.id
    )`;

  return [
    // ---------- Places and bookings ----------
    {
      id: 'overbooked-departures',
      level: 'error',
      title: 'No departure has more travelers than places (FR-BKG-03)',
      hint: 'Two bookings took the same last places. Contact one customer and move or cancel the booking.',
      sql: Prisma.sql`
        SELECT d.id AS "departureId", d."totalPlaces", COUNT(t.id)::int AS taken
        FROM departure d
        JOIN booking b ON b."departureId" = d.id
        JOIN traveler t ON t."bookingId" = b.id
        WHERE b.status IN ('CONFIRMED', 'COMPLETED') OR (b.status = 'PENDING' AND b."holdUntil" > ${NOW})
        GROUP BY d.id
        HAVING COUNT(t.id) > d."totalPlaces"`,
    },
    {
      id: 'booking-total',
      level: 'error',
      // ENH-02 (KAN-107): each traveler has a frozen price (adult, child or infant); the total is their sum.
      // ENH-03 (KAN-108): plus the single supplement for each single room.
      // ENH-04 (KAN-109): plus the extras chosen at booking.
      title: "Every booking total is its travelers' prices plus single rooms and extras, with at least one traveler (BR-01)",
      hint: 'The frozen price of these bookings does not add up. Check how they were created before charging or refunding.',
      sql: Prisma.sql`
        SELECT b.reference, b."pricePerPerson", b."totalPrice", COUNT(t.id)::int AS travelers, SUM(t.price) AS "travelersTotal"
        FROM booking b LEFT JOIN traveler t ON t."bookingId" = b.id
        GROUP BY b.id
        HAVING COUNT(t.id) = 0 OR COUNT(t.id) > 9 OR b."totalPrice" < 0
          OR b."totalPrice" <> SUM(t.price) + COALESCE(b."singleSupplement", 0) * COUNT(DISTINCT t."roomNo") FILTER (WHERE t."roomType" = 'SINGLE')
            + COALESCE((SELECT SUM(e.amount) FROM booking_extra e WHERE e."bookingId" = b.id), 0) - COALESCE(b."promoDiscount", 0)`,
    },
    {
      id: 'booking-reference',
      level: 'error',
      title: 'Every booking reference has 6 readable characters (FR-BKG-04)',
      hint: 'These references cannot be read out over the phone or found by search.',
      rows: async (tx) => (await tx.$queryRaw`SELECT reference FROM booking`).filter((r) => !REFERENCE.test(r.reference)),
    },
    {
      // A warning: confirmedAt arrived in migration 20261129141505 without a backfill, so older bookings lack it.
      id: 'booking-stamps',
      level: 'warning',
      title: 'Confirmed bookings have a confirmation time, cancelled ones a cancellation time, agent bookings their agent (FR-BKG-10)',
      hint: 'A status was written without the state machine, or the booking is older than the confirmedAt column. Popularity sorting ignores these.',
      sql: Prisma.sql`
        SELECT reference, status, channel FROM booking
        WHERE (status IN ('CONFIRMED', 'COMPLETED') AND "confirmedAt" IS NULL)
           OR (status IN ('CANCELLED', 'REFUNDED') AND "cancelledAt" IS NULL)
           OR (channel = 'AGENT' AND "createdByStaffId" IS NULL)`,
    },

    // ---------- Money ----------
    {
      id: 'confirmed-not-paid',
      level: 'error',
      title: 'Every confirmed or completed booking is fully paid (FR-PAY-02)',
      hint: 'These travelers hold places without having paid the full total. Check the payments with the agent.',
      sql: Prisma.sql`${money} SELECT reference, status, "totalPrice", paid, refunded FROM m
        WHERE status IN ('CONFIRMED', 'COMPLETED') AND paid - refunded < "totalPrice"`,
    },
    {
      id: 'paid-twice',
      level: 'warning',
      title: 'No booking kept more money than its total',
      hint: 'The customer paid more than the total (for example twice) and no refund was started. Refund the difference.',
      sql: Prisma.sql`${money} SELECT reference, status, "totalPrice", paid, refunded, "pendingRefunds" FROM m
        WHERE status IN ('CONFIRMED', 'COMPLETED') AND paid - refunded - "pendingRefunds" > "totalPrice"`,
    },
    {
      id: 'money-on-unconfirmed',
      level: 'error',
      title: 'No money is kept for a booking that never confirmed',
      hint: 'A payment arrived for a pending or expired booking and was not refunded (an automatic refund may have failed). Refund it.',
      sql: Prisma.sql`${money} SELECT reference, status, paid, refunded, "pendingRefunds" FROM m
        WHERE status IN ('PENDING', 'EXPIRED') AND paid - refunded - "pendingRefunds" > 0`,
    },
    {
      id: 'refunded-more-than-paid',
      level: 'error',
      title: 'No booking refunds more than it was paid (FR-PAY-06)',
      hint: 'Stop the pending refund and check the amounts before money leaves the agency.',
      sql: Prisma.sql`${money} SELECT reference, status, paid, refunded, "pendingRefunds" FROM m
        WHERE refunded + "pendingRefunds" > paid`,
    },
    {
      id: 'refund-status',
      level: 'error',
      title: 'Refunded bookings have every refund completed; cancelled ones with all refunds done are marked Refunded',
      hint: 'The booking status and its refunds disagree. Complete the pending refund or check the status change.',
      sql: Prisma.sql`${money} SELECT reference, status, refunded, "pendingRefunds", "policyRefunds" FROM m
        WHERE (status = 'REFUNDED' AND ("pendingRefunds" > 0 OR refunded = 0))
           OR (status = 'CANCELLED' AND "policyRefunds" > 0 AND "pendingRefunds" = 0)`,
    },
    {
      id: 'payment-rows',
      level: 'error',
      title: 'Every payment and refund row is complete (amount, receipt or gateway id, refund status)',
      hint: 'These rows cannot be traced to a receipt or a card transaction. Fill in the missing number.',
      sql: Prisma.sql`
        SELECT p.id, b.reference, p.type, p.method, p."refundStatus" FROM payment p JOIN booking b ON b.id = p."bookingId"
        WHERE p.amount <= 0
           OR (p.type = 'REFUND' AND p."refundStatus" IS NULL)
           OR (p.type = 'PAYMENT' AND p."refundStatus" IS NOT NULL)
           OR (p.type = 'PAYMENT' AND p.method = 'CARD' AND p."gatewayTxnId" IS NULL)
           OR (p.method IN ('CASH', 'BANK_TRANSFER') AND (p.type = 'PAYMENT' OR p."refundStatus" = 'COMPLETED')
               AND COALESCE(TRIM(p."receiptNo"), '') = '')
           OR p.currency <> UPPER(p.currency)`,
    },

    // ---------- Catalog and policy ----------
    {
      id: 'departure-dates',
      level: 'error',
      title: 'Every departure returns after it leaves and has at least 1 place (FR-CAT-03)',
      hint: 'Edit the departure dates or places.',
      sql: Prisma.sql`SELECT id, "departureDate", "returnDate", "totalPlaces" FROM departure
        WHERE "returnDate" <= "departureDate" OR "totalPlaces" < 1`,
    },
    {
      id: 'promotions',
      level: 'error',
      title: 'Promotions are valid and seasonal prices never overlap (FR-CAT-04)',
      hint: 'Two seasonal prices covering the same day make the price unpredictable. Edit or delete one.',
      sql: Prisma.sql`
        SELECT id, "packageId", type, value, NULL::int AS "overlapsWith" FROM promotion
        WHERE "endDate" < "startDate" OR value <= 0 OR (type = 'DISCOUNT' AND (value < 1 OR value > 100))
        UNION ALL
        SELECT a.id, a."packageId", a.type, a.value, b.id FROM promotion a
        JOIN promotion b ON a."packageId" = b."packageId" AND a.id < b.id AND a.type = 'SEASONAL_PRICE' AND b.type = 'SEASONAL_PRICE'
          AND a."startDate" <= b."endDate" AND b."startDate" <= a."endDate"`,
    },
    {
      id: 'cancellation-policy',
      level: 'error',
      title: 'The cancellation policy in force covers every day from 0 upwards, once (BR-05)',
      hint: 'Some cancellations would get no rule or two rules. Fix the policy (FR-ADM-04).',
      rows: async (tx) => {
        const rules = await tx.$queryRaw`
          SELECT "minDaysBefore", "maxDaysBefore", "refundPercent" FROM cancellation_rule
          WHERE "validFrom" = (SELECT MAX("validFrom") FROM cancellation_rule WHERE "validFrom" <= ${NOW})
          ORDER BY "minDaysBefore"`;
        if (!rules.length) return []; // the defaults (SRS Table 20) apply; reported by 'policy-stored'
        const problems = [];
        let expected = 0;
        rules.forEach((r, i) => {
          if (r.minDaysBefore !== expected) problems.push({ rule: i + 1, problem: `starts at ${r.minDaysBefore} days, expected ${expected}` });
          if (r.refundPercent < 0 || r.refundPercent > 100) problems.push({ rule: i + 1, problem: `refund ${r.refundPercent}%` });
          const last = i === rules.length - 1;
          if (r.maxDaysBefore === null && !last) problems.push({ rule: i + 1, problem: 'has no upper limit but is not the last rule' });
          if (last && r.maxDaysBefore !== null) problems.push({ rule: i + 1, problem: `bookings more than ${r.maxDaysBefore} days ahead get no rule` });
          if (r.maxDaysBefore !== null && r.maxDaysBefore < r.minDaysBefore) problems.push({ rule: i + 1, problem: 'ends before it starts' });
          expected = (r.maxDaysBefore ?? 0) + 1;
        });
        return problems;
      },
    },
    {
      id: 'policy-stored',
      level: 'warning',
      title: 'The cancellation policy is stored in the database',
      hint: 'The table is empty, so the built-in SRS Table 20 applies. Run the seed or save the policy once.',
      rows: async (tx) => ((await tx.$queryRaw`SELECT COUNT(*)::int AS n FROM cancellation_rule`)[0].n ? [] : [{ rules: 0 }]),
    },
    {
      id: 'reviews',
      level: 'error',
      title: 'Reviews exist only for completed trips, rated 1 to 5 (BR-06)',
      hint: 'Hide or remove reviews of trips that never happened.',
      sql: Prisma.sql`SELECT r.id, b.reference, b.status, r.rating FROM review r JOIN booking b ON b.id = r."bookingId"
        WHERE b.status <> 'COMPLETED' OR r.rating NOT BETWEEN 1 AND 5`,
    },

    // ---------- Accounts and security ----------
    {
      id: 'super-admin',
      level: 'error',
      title: 'At least one active super admin can log in',
      hint: 'Nobody can manage branches and staff. Run: npm run make-super-admin -w server',
      rows: async (tx) =>
        (await tx.$queryRaw`SELECT COUNT(*)::int AS n FROM staff_user WHERE role = 'SUPER_ADMIN' AND status = 'ACTIVE' AND "passwordHash" IS NOT NULL`)[0].n
          ? []
          : [{ activeSuperAdmins: 0 }],
    },
    {
      id: 'staff-branches',
      level: 'error',
      title: 'Agents and administrators belong to an open branch; super admins to none',
      hint: 'Move these people to an open branch, or deactivate them (FR-ACC-06).',
      sql: Prisma.sql`
        SELECT s.id, s.role, s."branchId", br.active AS "branchOpen" FROM staff_user s LEFT JOIN branch br ON br.id = s."branchId"
        WHERE s.status <> 'DEACTIVATED' AND (
          (s.role IN ('AGENT', 'ADMINISTRATOR') AND (s."branchId" IS NULL OR br.active = false))
          OR (s.role = 'SUPER_ADMIN' AND s."branchId" IS NOT NULL))`,
    },
    {
      id: 'password-hashes',
      level: 'error',
      title: 'Every stored password is a salted bcrypt hash (NFR-SEC-02)',
      hint: 'A password may be stored in a readable form. Force a reset for these accounts.',
      rows: async (tx) => {
        const rows = await tx.$queryRaw`
          SELECT 'customer' AS kind, id, "passwordHash" FROM customer WHERE "passwordHash" IS NOT NULL
          UNION ALL SELECT 'staff', id, "passwordHash" FROM staff_user WHERE "passwordHash" IS NOT NULL`;
        return rows.filter((r) => !BCRYPT.test(r.passwordHash)).map(({ kind, id }) => ({ kind, id }));
      },
    },
    {
      id: 'emails',
      level: 'error',
      title: 'Emails are stored trimmed and lower-case, and one email is one account',
      hint: 'These people cannot log in (login lower-cases the email) or would share an account. Fix the email.',
      sql: Prisma.sql`
        SELECT 'customer' AS kind, id FROM customer WHERE email <> LOWER(TRIM(email))
        UNION ALL SELECT 'staff', id FROM staff_user WHERE email <> LOWER(TRIM(email))
        UNION ALL SELECT 'customer+staff', c.id FROM customer c JOIN staff_user s ON LOWER(c.email) = LOWER(s.email)`,
    },
    {
      id: 'passport-storage',
      level: 'error',
      title: 'Passport numbers are encrypted, and this server\'s ENCRYPTION_KEY can read them (NFR-SEC-03)',
      hint: 'Either a passport is stored without encryption, or ENCRYPTION_KEY is not the key the data was written with. Do not change the key: restore the right one.',
      rows: async (tx) => {
        const bad = (await tx.$queryRaw`
          SELECT id FROM traveler WHERE LENGTH("passportLast3") <> 3 OR "passportNoEncrypted" !~ '^[A-Za-z0-9+/=]+\\.[A-Za-z0-9+/=]+\\.[A-Za-z0-9+/=]+$'
        `).map((r) => ({ travelerId: r.id, problem: 'not encrypted' }));
        const sample = await tx.$queryRaw`
          SELECT id, "passportNoEncrypted", "passportLast3" FROM traveler ORDER BY id DESC LIMIT ${PASSPORT_SAMPLE}`;
        for (const t of sample) {
          try {
            if (!decrypt(t.passportNoEncrypted).endsWith(t.passportLast3)) bad.push({ travelerId: t.id, problem: 'last 3 characters do not match' });
          } catch {
            bad.push({ travelerId: t.id, problem: 'cannot be decrypted with this key' });
          }
        }
        return bad;
      },
    },
    {
      id: 'passports-valid',
      level: 'warning',
      title: 'Travelers on upcoming trips have passports valid until the return date (FR-BKG-02)',
      hint: 'Ask these customers for their renewed passport before departure.',
      sql: Prisma.sql`
        SELECT b.reference, t.id AS "travelerId" FROM traveler t JOIN booking b ON b.id = t."bookingId" JOIN departure d ON d.id = b."departureId"
        WHERE b.status IN ('PENDING', 'CONFIRMED') AND d."returnDate" >= ${today}::date AND t."passportExpiry" < d."returnDate"`,
    },

    // ---------- Timed jobs (M12) and the email outbox ----------
    {
      id: 'job-expire-holds',
      level: 'warning',
      title: 'Unpaid bookings expire when their hold ends (FR-BKG-08, every minute)',
      hint: 'The expire-holds job seems stopped: these holds ended over 10 minutes ago. Check the server log for [job] expire-holds.',
      sql: Prisma.sql`SELECT reference, "holdUntil" FROM booking WHERE status = 'PENDING' AND "holdUntil" < ${MINUTES_AGO(10)}`,
    },
    {
      id: 'job-complete-trips',
      level: 'warning',
      title: 'Trips are marked Completed the day after return (FR-BKG-09, daily 00:05)',
      hint: 'The complete-bookings job seems stopped. Check the server log for [job] complete-bookings.',
      sql: Prisma.sql`SELECT b.reference, d."returnDate" FROM booking b JOIN departure d ON d.id = b."departureId"
        WHERE b.status = 'CONFIRMED' AND d."returnDate" < (${today}::date - 1)`,
    },
    {
      id: 'job-departed',
      level: 'warning',
      title: 'Departures that have left are no longer Open',
      hint: 'The complete-bookings job also closes past departures; it seems stopped.',
      sql: Prisma.sql`SELECT id, "departureDate" FROM departure WHERE status = 'OPEN' AND "departureDate" < (${today}::date - 1)`,
    },
    {
      id: 'email-outbox',
      level: 'warning',
      title: 'Emails are being sent (no failed or stuck messages)',
      hint: 'Check the SMTP settings and the retry-emails job.',
      sql: Prisma.sql`SELECT id, status, attempts FROM email_message
        WHERE status = 'FAILED' OR (status = 'WAITING' AND "nextTryAt" < ${MINUTES_AGO(60)})`,
    },

    // ---------- Schema ----------
    {
      id: 'migrations',
      level: 'error',
      title: 'Every migration in the code is applied, and none failed',
      hint: 'Run: npx prisma migrate deploy (in server/). A failed migration needs prisma migrate resolve.',
      rows: async (tx) => {
        const inCode = fs.readdirSync(MIGRATIONS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
        const applied = await tx.$queryRaw`SELECT migration_name, finished_at, rolled_back_at FROM _prisma_migrations`;
        const ok = new Set(applied.filter((m) => m.finished_at && !m.rolled_back_at).map((m) => m.migration_name));
        return [
          ...inCode.filter((name) => !ok.has(name)).map((name) => ({ migration: name, problem: 'not applied' })),
          ...applied.filter((m) => !m.finished_at && !m.rolled_back_at).map((m) => ({ migration: m.migration_name, problem: 'failed' })),
        ];
      },
    },
  ];
}

// Returns [{ id, level, ok, title, count, samples, hint }]. db: a PrismaClient.
async function runDatabaseChecks(db, { now = new Date(), sampleLimit = 5, only } = {}) {
  const today = localTime(now).date;
  const checks = defineChecks({ now, today }).filter((c) => !only || only.includes(c.id));
  return db.$transaction(
    async (tx) => {
      await tx.$executeRawUnsafe('SET TRANSACTION READ ONLY');
      const results = [];
      for (const c of checks) {
        const rows = c.sql ? await tx.$queryRaw(c.sql) : await c.rows(tx);
        results.push({
          id: c.id,
          level: c.level,
          ok: rows.length === 0,
          title: c.title,
          count: rows.length,
          samples: rows.slice(0, sampleLimit).map(plain),
          hint: rows.length ? c.hint : null,
        });
      }
      return results;
    },
    { timeout: 120_000, maxWait: 20_000 },
  );
}

module.exports = { runDatabaseChecks };
