// BR-01 price rule (FR-CAT-04): seasonal price by departure date, best discount by booking date, rounded half-up.
const { computePrice, totalFor } = require('../pricing');

const promo = (type, value, startDate, endDate, name = type) => ({ type, value, startDate, endDate, name });
const summer = promo('SEASONAL_PRICE', '990', '2027-07-01', '2027-08-31', 'Summer');

describe('computePrice (BR-01)', () => {
  test('TC-CAT-04-01: a seasonal price applies by departure date', () => {
    const july = computePrice({ basePrice: '890', departureDate: '2027-07-03', bookingDate: '2027-03-01', promotions: [summer] });
    expect(july).toMatchObject({ pricePerPerson: '990.00', seasonalPrice: '990.00', discountPercent: 0 });
    const sept = computePrice({ basePrice: '890', departureDate: '2027-09-18', bookingDate: '2027-07-01', promotions: [summer] });
    expect(sept).toMatchObject({ pricePerPerson: '890.00', seasonalPrice: null });
    expect(totalFor(july.pricePerPerson, 2)).toBe('1980.00');
  });

  test('the seasonal window includes its first and last day', () => {
    for (const d of ['2027-07-01', '2027-08-31']) {
      expect(computePrice({ basePrice: '890', departureDate: d, bookingDate: '2027-01-01', promotions: [summer] }).pricePerPerson).toBe('990.00');
    }
    expect(computePrice({ basePrice: '890', departureDate: '2027-09-01', bookingDate: '2027-01-01', promotions: [summer] }).pricePerPerson).toBe('890.00');
  });

  test('TC-CAT-04-02: only the largest active discount applies, chosen by booking date', () => {
    const promotions = [promo('DISCOUNT', '10', '2027-02-15', '2027-03-15', 'Spring Sale'), promo('DISCOUNT', '15', '2027-03-01', '2027-03-31', 'Early Bird')];
    const p = computePrice({ basePrice: '650', departureDate: '2027-06-12', bookingDate: '2027-03-01', promotions });
    expect(p).toMatchObject({ pricePerPerson: '552.50', discountPercent: 15, promotionName: 'Early Bird', priceBeforeDiscount: '650.00' });
    expect(totalFor(p.pricePerPerson, 2)).toBe('1105.00');
    // Before Early Bird starts, only Spring Sale is active.
    expect(computePrice({ basePrice: '650', departureDate: '2027-06-12', bookingDate: '2027-02-20', promotions }).pricePerPerson).toBe('585.00');
  });

  test('a discount is taken off the seasonal price', () => {
    const p = computePrice({ basePrice: '890', departureDate: '2027-07-03', bookingDate: '2027-03-05', promotions: [summer, promo('DISCOUNT', '10', '2027-03-01', '2027-03-31')] });
    expect(p.pricePerPerson).toBe('891.00');
  });

  test('cents are rounded half-up, never with floating-point errors', () => {
    // 333.33 * 0.85 = 283.3305 -> 283.33 ; 0.15 * 0.5 = 0.075 -> 0.08
    expect(computePrice({ basePrice: '333.33', departureDate: '2027-01-01', bookingDate: '2027-01-01', promotions: [promo('DISCOUNT', '15', '2027-01-01', '2027-01-01')] }).pricePerPerson).toBe('283.33');
    expect(computePrice({ basePrice: '0.15', departureDate: '2027-01-01', bookingDate: '2027-01-01', promotions: [promo('DISCOUNT', '50', '2027-01-01', '2027-01-01')] }).pricePerPerson).toBe('0.08');
    expect(totalFor('0.10', 3)).toBe('0.30');
  });

  test('Date objects from DATE columns work the same as strings', () => {
    const p = computePrice({
      basePrice: '890',
      departureDate: new Date('2027-07-03T00:00:00Z'),
      bookingDate: '2027-03-01',
      promotions: [{ ...summer, startDate: new Date('2027-07-01T00:00:00Z'), endDate: new Date('2027-08-31T00:00:00Z') }],
    });
    expect(p.pricePerPerson).toBe('990.00');
  });
});

// ENH-02 (KAN-107): child and infant rates on top of the BR-01 price, by age on the departure date.
describe('child and infant prices (ENH-02)', () => {
  const { travelerPrices, sumPrices, priceLines } = require('../pricing');
  const { ageOn, priceCategory, packageSchema } = require('@bb/shared');

  test('the rate is a percentage of the final adult price (after the discount), rounded half-up to cents', () => {
    const p = computePrice({ basePrice: '650', departureDate: '2027-06-12', bookingDate: '2027-03-01', promotions: [promo('DISCOUNT', '15', '2027-03-01', '2027-03-31')], childPercent: 75, infantPercent: 10 });
    expect(p).toMatchObject({ pricePerPerson: '552.50', childPrice: '414.38', infantPrice: '55.25' }); // 414.375 rounds up
  });

  test('ages are counted on the departure date: a birthday on that day counts', () => {
    expect(ageOn('2015-06-12', '2027-06-12')).toBe(12);
    expect(ageOn('2015-06-13', '2027-06-12')).toBe(11);
    expect(ageOn('2024-02-29', '2027-02-28')).toBe(2); // born on Feb 29: not 3 until March 1
    const rates = { childPrice: '487.50', infantPrice: '65.00' };
    expect(priceCategory('2025-06-13', '2027-06-12', rates)).toBe('INFANT'); // 1 day short of 2
    expect(priceCategory('2025-06-12', '2027-06-12', rates)).toBe('CHILD'); // 2 on the day
    expect(priceCategory('2015-06-13', '2027-06-12', rates)).toBe('CHILD'); // 11
    expect(priceCategory('2015-06-12', '2027-06-12', rates)).toBe('ADULT'); // 12 on the day
  });

  test('without a rate the traveler is an adult at the adult price', () => {
    expect(priceCategory('2020-01-01', '2027-06-12', {})).toBe('ADULT');
    expect(priceCategory('2026-01-01', '2027-06-12', { childPrice: '487.50' })).toBe('ADULT'); // infant, no infant rate
  });

  test('TC-ENH-02-01: 2 adults, a 7-year-old and a 1-year-old on a $650 package with 75% and 10% cost $1,852.50', () => {
    const prices = computePrice({ basePrice: '650', departureDate: '2027-06-12', bookingDate: '2027-03-01', childPercent: 75, infantPercent: 10 });
    const rows = travelerPrices(prices, '2027-06-12', [{ dateOfBirth: '1988-04-02' }, { dateOfBirth: '1986-09-20' }, { dateOfBirth: '2020-03-01' }, { dateOfBirth: '2026-01-15' }]);
    expect(rows.map((r) => r.priceCategory)).toEqual(['ADULT', 'ADULT', 'CHILD', 'INFANT']);
    expect(sumPrices(rows)).toBe('1852.50');
    expect(priceLines(rows).map((l) => [l.label, l.count, l.amount])).toEqual([
      ['Adult', 2, '1300.00'],
      ['Child (2-11)', 1, '487.50'],
      ['Infant (under 2)', 1, '65.00'],
    ]);
  });

  test('the admin form takes whole percentages from 0 to 100, or empty for no rate', () => {
    const base = { destinationId: 1, title: 'T', description: 'D', durationDays: 5, pricePerPerson: '650', includedServices: 'Hotel' };
    expect(packageSchema.parse({ ...base, childPercent: '75', infantPercent: '' })).toMatchObject({ childPercent: 75, infantPercent: null });
    expect(packageSchema.parse(base).childPercent).toBeUndefined();
    for (const bad of ['101', '-1', '7.5', 'abc']) expect(packageSchema.safeParse({ ...base, childPercent: bad }).success).toBe(false);
  });
});
