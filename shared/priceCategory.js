// ENH-02 (KAN-107): which price a traveler pays, by age on the DEPARTURE date. Shared so the booking form's
// running total and the server's frozen price always agree. Dates are 'YYYY-MM-DD' (no time zone).
const CHILD_MIN_AGE = 2; // under 2: infant
const ADULT_MIN_AGE = 12; // 2 to 11: child; 12 and over: adult

const PRICE_CATEGORIES = ['ADULT', 'CHILD', 'INFANT'];
const PRICE_CATEGORY_LABEL = { ADULT: 'Adult', CHILD: 'Child (2-11)', INFANT: 'Infant (under 2)' };

// Whole years between the date of birth and the date: a 12th birthday ON the departure date counts as 12.
function ageOn(dateOfBirth, date) {
  const [by, bm, bd] = dateOfBirth.split('-').map(Number);
  const [y, m, d] = date.split('-').map(Number);
  return y - by - (m < bm || (m === bm && d < bd) ? 1 : 0);
}

// rates: { childPrice, infantPrice } of the departure; null when the package has no such rate. Without a rate the
// traveler pays the adult price and is recorded as ADULT, so packages without rates behave exactly as before.
function priceCategory(dateOfBirth, departureDate, rates = {}) {
  if (!dateOfBirth || !/^\d{4}-\d{2}-\d{2}$/.test(dateOfBirth)) return 'ADULT';
  const age = ageOn(dateOfBirth, departureDate);
  if (age < CHILD_MIN_AGE && rates.infantPrice != null) return 'INFANT';
  if (age >= CHILD_MIN_AGE && age < ADULT_MIN_AGE && rates.childPrice != null) return 'CHILD';
  return 'ADULT';
}

// The price for a category, from the departure's prices ({ pricePerPerson, childPrice, infantPrice }).
const priceOfCategory = (category, prices) =>
  category === 'INFANT' ? prices.infantPrice : category === 'CHILD' ? prices.childPrice : prices.pricePerPerson;

module.exports = {
  CHILD_MIN_AGE,
  ADULT_MIN_AGE,
  PRICE_CATEGORIES,
  PRICE_CATEGORY_LABEL,
  ageOn,
  priceCategory,
  priceOfCategory,
};
