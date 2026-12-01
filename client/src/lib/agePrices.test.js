// ENH-02 (KAN-107): the booking form shows the same total as the server. Run with `npm test -w client`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { agePriceNote, bookingTotal } from './agePrices.js';

const departure = { departureDate: '2027-06-12', pricePerPerson: '650.00', childPrice: '487.50', infantPrice: '65.00' };

test('2 adults, a 7-year-old and a 1-year-old: $1,852.50, one line per category', () => {
  const r = bookingTotal(departure, [
    { dateOfBirth: '1988-04-02' },
    { dateOfBirth: '1986-09-20' },
    { dateOfBirth: '2020-03-01' },
    { dateOfBirth: '2026-01-15' },
  ]);
  assert.equal(r.total, '1852.50');
  assert.deepEqual(
    r.lines.map((l) => [l.label, l.count, l.unitPrice, l.amount]),
    [
      ['Adult', 2, '650.00', '1300.00'],
      ['Child (2-11)', 1, '487.50', '487.50'],
      ['Infant (under 2)', 1, '65.00', '65.00'],
    ],
  );
});

test('a date of birth not typed yet counts as an adult', () => {
  assert.equal(bookingTotal(departure, [{ dateOfBirth: '' }, {}]).total, '1300.00');
});

test('a package without age rates: everyone pays the adult price, and no note is shown', () => {
  const plain = { departureDate: '2027-06-12', pricePerPerson: '650.00' };
  const r = bookingTotal(plain, [{ dateOfBirth: '2020-03-01' }, { dateOfBirth: '2026-01-15' }]);
  assert.equal(r.total, '1300.00');
  assert.equal(r.hasAgePrices, false);
  assert.equal(agePriceNote(plain, String), null);
});

test('the package page note', () => {
  const fmt = (v) => `$${Number(v)}`;
  assert.equal(agePriceNote(departure, fmt), 'Children 2-11: $487.5, infants under 2: $65');
  assert.equal(agePriceNote({ infantPrice: '0.00' }, fmt), 'Infants under 2: $0');
});

test('ENH-03: 3 travelers in a double and a single on a $650 trip with a $180 supplement: $2,130', () => {
  const dep = { departureDate: '2027-06-12', pricePerPerson: '650.00', singleSupplement: '180.00' };
  const adult = { dateOfBirth: '1990-01-01' };
  const r = bookingTotal(dep, [adult, adult, adult], [
    { type: 'DOUBLE', travelers: [0, 1] },
    { type: 'SINGLE', travelers: [2] },
  ]);
  assert.equal(r.total, '2130.00');
  assert.deepEqual(r.lines.at(-1), { category: 'SINGLE_SUPPLEMENT', label: 'Single room supplement', unitPrice: '180.00', count: 1, amount: '180.00' });
});

test('ENH-04: insurance at $25 per person for 3 travelers plus a $40 transfer per booking adds $115', () => {
  const dep = {
    departureDate: '2027-06-12',
    pricePerPerson: '650.00',
    extras: [
      { id: 1, name: 'Travel insurance', price: '25.00', per: 'PERSON' },
      { id: 2, name: 'Airport transfer', price: '40.00', per: 'BOOKING' },
      { id: 3, name: 'Visa help', price: '30.00', per: 'BOOKING' },
    ],
  };
  const adult = { dateOfBirth: '1990-01-01' };
  const r = bookingTotal(dep, [adult, adult, adult], [], [1, 2]);
  assert.equal(r.total, '2065.00');
  assert.deepEqual(
    r.lines.filter((l) => l.category === 'EXTRA').map((l) => [l.label, l.count, l.amount]),
    [
      ['Travel insurance', 3, '75.00'],
      ['Airport transfer', 1, '40.00'],
    ],
  );
});
