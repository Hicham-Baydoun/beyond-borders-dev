// ENH-02 (KAN-107): the booking form's running total, one line per price category. The server freezes the same
// prices when the booking is created (same age rule from @bb/shared), so the total shown here is the one charged.
// Kept free of React so it can be tested with node:test.
import { PRICE_CATEGORY_LABEL, priceCategory, priceOfCategory } from '@bb/shared';

const cents = (v) => Math.round(Number(v) * 100);
const ORDER = ['ADULT', 'CHILD', 'INFANT'];

// departure: { departureDate, pricePerPerson, childPrice?, infantPrice? } from GET /departures/:id.
// travelers: the form values ([{ dateOfBirth: 'YYYY-MM-DD' or '' }]). A missing date of birth counts as an adult
// until it is typed, so the total never starts lower than it ends.
// Returns { lines: [{ category, label, unitPrice, count, amount }], total, hasAgePrices }; money as '1852.50'.
export function bookingTotal(departure, travelers) {
  const counts = new Map();
  for (const t of travelers) {
    const category = priceCategory(t?.dateOfBirth, departure.departureDate, departure);
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  const lines = ORDER.filter((c) => counts.has(c)).map((category) => {
    const unit = cents(priceOfCategory(category, departure));
    const count = counts.get(category);
    return {
      category,
      label: PRICE_CATEGORY_LABEL[category],
      unitPrice: (unit / 100).toFixed(2),
      count,
      amount: ((unit * count) / 100).toFixed(2),
    };
  });
  const total = lines.reduce((sum, l) => sum + cents(l.amount), 0);
  return {
    lines,
    total: (total / 100).toFixed(2),
    hasAgePrices: departure.childPrice != null || departure.infantPrice != null,
  };
}

// "Children 2-11: $487.50, infants: $65" for a price view; null when the package has no age rates.
// format: the page's money formatter (formatPrice).
export function agePriceNote(price, format) {
  const parts = [];
  if (price?.childPrice != null) parts.push(`Children 2-11: ${format(price.childPrice)}`);
  if (price?.infantPrice != null)
    parts.push(`${parts.length ? 'infants' : 'Infants'} under 2: ${format(price.infantPrice)}`);
  return parts.length ? parts.join(', ') : null;
}
