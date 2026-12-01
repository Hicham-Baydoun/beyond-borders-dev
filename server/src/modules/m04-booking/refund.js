// FR-BKG-06, BR-05: how much a cancelled booking gets back. A pure function, unit-tested at the 30/29/15/14-day edges.
//
// - daysBefore = departure date minus today (agency calendar days).
// - The rule whose [minDaysBefore, maxDaysBefore] range holds daysBefore gives the percentage (Table 20:
//   30+ days 90%, 15-29 days 50%, under 15 days 0%).
// - The percentage applies to the amount actually paid (completed payments minus completed refunds).
// - Money is Prisma Decimal, rounded half-up to cents.
const { Prisma } = require('@prisma/client');

const D = Prisma.Decimal;
const DAY_MS = 86_400_000;

const daysBetween = (fromIso, toIso) => Math.round((Date.parse(`${toIso}T00:00:00Z`) - Date.parse(`${fromIso}T00:00:00Z`)) / DAY_MS);

const ruleFor = (rules, daysBefore) =>
  rules.find((r) => daysBefore >= r.minDaysBefore && (r.maxDaysBefore === null || r.maxDaysBefore === undefined || daysBefore <= r.maxDaysBefore));

// amountPaid: Decimal | string | number. departureDate, today: 'YYYY-MM-DD'.
// extras (ENH-04, KAN-109): the booking's extras, { refundable, nonRefundable } totals. The percentage applies to the
// TRIP part of what was paid; refundable extras come back in full, non-refundable ones (insurance) never.
// Returns { amountPaid, daysBefore, percent, refundAmount, tripRefund, extrasRefund } with money as 2-decimal strings.
function calculateRefund({ amountPaid, departureDate, today, rules, extras = { refundable: 0, nonRefundable: 0 } }) {
  const paid = new D(amountPaid);
  const daysBefore = daysBetween(today, departureDate);
  const percent = ruleFor(rules, daysBefore)?.refundPercent ?? 0;
  const extrasPaid = D.min(paid, new D(extras.refundable).plus(extras.nonRefundable));
  const tripPaid = paid.minus(extrasPaid);
  const tripRefund = tripPaid.times(percent).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP);
  const extrasRefund = D.min(extrasPaid, new D(extras.refundable));
  const refundAmount = tripRefund.plus(extrasRefund);
  return {
    amountPaid: paid.toFixed(2),
    daysBefore,
    percent,
    refundAmount: refundAmount.toFixed(2),
    // The split is only shown when the booking has extras; without them the quote is exactly as before.
    ...(extrasPaid.gt(0) && { tripRefund: tripRefund.toFixed(2), extrasRefund: extrasRefund.toFixed(2) }),
  };
}

module.exports = { calculateRefund, daysBetween };
