// KAN-116: a customer who chose Arabic gets the invoice and the itinerary in Arabic, mirrored; the others see no change.
const fs = require('fs');
const path = require('path');
const { invoicePdf, itineraryPdf } = require('../service');
const { wordsFor, ARABIC } = require('../words');

const booking = (language) => ({
  reference: 'K7P2QX',
  confirmedAt: new Date('2027-03-01T10:00:00Z'),
  cancelledAt: null,
  customer: { fullName: 'رنا خوري', email: 'rana@example.com', language },
  departure: {
    departureDate: '2027-06-12',
    returnDate: '2027-06-16',
    package: { title: 'Istanbul City Break', description: '', includedServices: 'Flights, hotel', destination: { name: 'Istanbul', country: 'Turkey' } },
  },
  travelers: [
    { fullName: 'رنا خوري', priceCategory: 'ADULT', price: '650.00' },
    { fullName: 'Lea Khoury', priceCategory: 'CHILD', price: '487.50' },
  ],
  priceLines: [
    { category: 'ADULT', label: 'Adult', unitPrice: '650.00', count: 1, amount: '650.00' },
    { category: 'CHILD', label: 'Child (2-11)', unitPrice: '487.50', count: 1, amount: '487.50' },
  ],
  pricePerPerson: '650.00',
  totalPrice: '1137.50',
  extras: [],
  payments: [{ type: 'PAYMENT', method: 'CARD', amount: '1137.50', paidOn: '2027-03-01', transactionId: 'pi_1' }],
});

test('the words: Arabic for an Arabic customer, English for everyone else', () => {
  expect(wordsFor('ar').say('Invoice')).toBe('فاتورة');
  expect(wordsFor('ar').direction).toBe('rtl');
  expect(wordsFor('ar').say('Your time in {place}, as described in the programme.', { place: 'Istanbul' })).toBe('وقتكم في Istanbul بحسب البرنامج.');
  for (const language of ['en', undefined, null]) {
    expect(wordsFor(language).say('Invoice')).toBe('Invoice');
    expect(wordsFor(language).direction).toBe('ltr');
  }
});

test('every text of the two documents has its Arabic', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'service.js'), 'utf8');
  const used = [...source.matchAll(/say\('((?:[^'\\]|\\.)*)'/g)].map((m) => m[1]);
  expect(used.length).toBeGreaterThan(20);
  expect(used.filter((text) => !ARABIC[text])).toEqual([]);
});

describe.each([
  ['invoice', invoicePdf],
  ['itinerary', itineraryPdf],
])('%s', (kind, make) => {
  test('is a PDF in Arabic, different from the English one', () => {
    const ar = make(booking('ar'));
    const en = make(booking('en'));
    expect(ar.subarray(0, 5).toString()).toBe('%PDF-');
    expect(ar.equals(en)).toBe(false);
    expect(ar.toString('latin1')).not.toContain('(Payments)'); // the English heading, in plain Helvetica
    if (kind === 'invoice') expect(en.toString('latin1')).toContain('(Payments)');
  });

  test('no language means English, as before', () => {
    expect(make(booking(undefined)).equals(make(booking('en')))).toBe(true);
  });
});
