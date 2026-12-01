// BR-01, the price rule (FR-CAT-04). A pure function, so it is easy to unit-test and reuse.
//
// - The price per person is the package's normal price, or its seasonal price if one covers the DEPARTURE date.
// - A discount active on the day of BOOKING lowers that price by its percentage.
// - If several discounts are active, only the largest applies.
// - Money is Prisma Decimal, rounded half-up to cents; never floats.
// - ENH-02 (KAN-107): a child or infant rate is a percentage of that final adult price, applied on top.
const { Prisma } = require('@prisma/client');
const { PRICE_CATEGORY_LABEL, priceCategory, priceOfCategory } = require('@bb/shared');

const D = Prisma.Decimal;
const day = (d) => (typeof d === 'string' ? d : d.toISOString().slice(0, 10)); // DATE columns arrive at UTC midnight
const covers = (p, date) => day(p.startDate) <= date && date <= day(p.endDate);

const percentOf = (price, percent) => new D(price).times(percent).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2);

// promotions: rows of the package's promotion table. departureDate / bookingDate: 'YYYY-MM-DD' or Date.
// childPercent / infantPercent: the package's age rates (null = none).
// ignoreDiscounts (ENH-05): the price a promo code starts from, when it replaces the automatic discount (BR-01).
function computePrice({ basePrice, departureDate, bookingDate, promotions = [], childPercent = null, infantPercent = null, ignoreDiscounts = false }) {
  const dep = day(departureDate);
  const booked = day(bookingDate);
  const seasonal = promotions.find((p) => p.type === 'SEASONAL_PRICE' && covers(p, dep));
  const best = promotions
    .filter((p) => !ignoreDiscounts && p.type === 'DISCOUNT' && covers(p, booked))
    .reduce((top, p) => (top && new D(top.value).gte(p.value) ? top : p), null);

  const beforeDiscount = new D(seasonal ? seasonal.value : basePrice);
  const percent = best ? new D(best.value) : new D(0);
  const pricePerPerson = beforeDiscount.times(new D(100).minus(percent)).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP);

  return {
    basePrice: new D(basePrice).toFixed(2),
    seasonalPrice: seasonal ? beforeDiscount.toFixed(2) : null,
    discountPercent: percent.toNumber(),
    promotionName: best?.name ?? null,
    priceBeforeDiscount: beforeDiscount.toFixed(2), // shown crossed out when a discount applies
    pricePerPerson: pricePerPerson.toFixed(2),
    // ENH-02: only when the package has that rate; without it the traveler pays pricePerPerson.
    ...(childPercent != null && { childPrice: percentOf(pricePerPerson, childPercent) }),
    ...(infantPercent != null && { infantPrice: percentOf(pricePerPerson, infantPercent) }),
  };
}

// ENH-02: each traveler's category and price, by age on the departure date. prices: a computePrice() result.
// travelers: [{ dateOfBirth: 'YYYY-MM-DD', ... }]. Returns [{ priceCategory, price }] in the same order.
function travelerPrices(prices, departureDate, travelers) {
  const dep = day(departureDate);
  return travelers.map((t) => {
    const category = priceCategory(t.dateOfBirth ? day(t.dateOfBirth) : '', dep, prices); // not typed yet: adult
    return { priceCategory: category, price: new D(priceOfCategory(category, prices)).toFixed(2) };
  });
}

// The booking total: the sum of the travelers' frozen prices.
const sumPrices = (rows) => rows.reduce((sum, r) => sum.plus(r.price), new D(0)).toFixed(2);

// ENH-03 (KAN-108): how many single rooms the travelers sleep in (rows with roomNo and roomType).
const singleRooms = (travelers) => new Set(travelers.filter((t) => t.roomType === 'SINGLE').map((t) => t.roomNo)).size;

// Invoice, review step and Stripe lines: one line per category and price, adults first, then the single room
// supplement when there is one. singleSupplement: the booking's frozen amount per single room (or null).
// [{ category, label, unitPrice, count, amount }]
const ORDER = { ADULT: 0, CHILD: 1, INFANT: 2 };
function priceLines(travelers, singleSupplement = null) {
  const lines = new Map();
  for (const t of travelers) {
    const unitPrice = new D(t.price).toFixed(2);
    const key = `${t.priceCategory}:${unitPrice}`;
    const line = lines.get(key) ?? { category: t.priceCategory, label: PRICE_CATEGORY_LABEL[t.priceCategory], unitPrice, count: 0 };
    line.count += 1;
    lines.set(key, line);
  }
  const out = [...lines.values()]
    .map((l) => ({ ...l, amount: new D(l.unitPrice).times(l.count).toFixed(2) }))
    .sort((a, b) => ORDER[a.category] - ORDER[b.category] || Number(b.unitPrice) - Number(a.unitPrice));
  const singles = singleSupplement == null ? 0 : singleRooms(travelers);
  if (singles > 0 && new D(singleSupplement).gt(0)) {
    const unitPrice = new D(singleSupplement).toFixed(2);
    out.push({ category: 'SINGLE_SUPPLEMENT', label: 'Single room supplement', unitPrice, count: singles, amount: new D(unitPrice).times(singles).toFixed(2) });
  }
  return out;
}

// The booking total: every price line added up (travelers, then single rooms).
const linesTotal = (lines) => lines.reduce((sum, l) => sum.plus(l.amount), new D(0)).toFixed(2);

// Total for n travelers, frozen on the booking (BR-01).
const totalFor = (pricePerPerson, travelers) => new D(pricePerPerson).times(travelers).toFixed(2);

module.exports = { computePrice, totalFor, travelerPrices, sumPrices, priceLines, linesTotal, singleRooms, percentOf, day };
