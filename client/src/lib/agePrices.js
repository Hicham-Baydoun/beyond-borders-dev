// ENH-02 (KAN-107): the booking form's running total, one line per price category. The server freezes the same
// prices when the booking is created (same age rule from @bb/shared), so the total shown here is the one charged.
// Kept free of React so it can be tested with node:test.
import shared from '@bb/shared';
import { mark, tx } from './text.js';

// The labels of @bb/shared's price categories, for the translation check (text.test.js).
export const PRICE_LABELS = [mark('Adult'), mark('Child (2-11)'), mark('Infant (under 2)')];

const { PRICE_CATEGORY_LABEL, priceCategory, priceOfCategory } = shared;

const cents = (v) => Math.round(Number(v) * 100);
const ORDER = ['ADULT', 'CHILD', 'INFANT'];

// departure: { departureDate, pricePerPerson, childPrice?, infantPrice? } from GET /departures/:id.
// travelers: the form values ([{ dateOfBirth: 'YYYY-MM-DD' or '' }]). A missing date of birth counts as an adult
// until it is typed, so the total never starts lower than it ends.
// rooms (ENH-03, KAN-108): the Rooms step's choice; each single room adds departure.singleSupplement.
// Returns { lines: [{ category, label, unitPrice, count, amount }], total, hasAgePrices }; money as '1852.50'.
// extraIds (ENH-04, KAN-109): the extras ticked; per-traveler extras count every traveler.
export function bookingTotal(departure, travelers, rooms = [], extraIds = []) {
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
      label: tx(PRICE_CATEGORY_LABEL[category]),
      unitPrice: (unit / 100).toFixed(2),
      count,
      amount: ((unit * count) / 100).toFixed(2),
    };
  });
  const singles = departure.singleSupplement == null ? 0 : rooms.filter((r) => r.type === 'SINGLE').length;
  if (singles > 0 && cents(departure.singleSupplement) > 0) {
    const unit = cents(departure.singleSupplement);
    lines.push({
      category: 'SINGLE_SUPPLEMENT',
      label: tx('Single room supplement'),
      unitPrice: (unit / 100).toFixed(2),
      count: singles,
      amount: ((unit * singles) / 100).toFixed(2),
    });
  }
  for (const e of (departure.extras ?? []).filter((x) => extraIds.includes(x.id))) {
    const count = e.per === 'PERSON' ? travelers.length : 1;
    lines.push({
      category: 'EXTRA',
      label: e.name,
      unitPrice: e.price,
      count,
      amount: ((cents(e.price) * count) / 100).toFixed(2),
    });
  }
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
  if (price?.childPrice != null) parts.push(tx('Children 2-11: {{childPrice}}', { childPrice: format(price.childPrice) }));
  if (price?.infantPrice != null)
    parts.push(`${parts.length ? 'infants' : tx('Infants')} under 2: ${format(price.infantPrice)}`);
  return parts.length ? parts.join(', ') : null;
}

