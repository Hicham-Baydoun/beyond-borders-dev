// KAN-116: every email a customer gets exists in Arabic, says the same things, and English customers see no change.
const templates = require('../templates');
const arabic = require('../templatesArabic');

const customer = (language) => ({ fullName: '<Rana> Test', language });
const booking = (language) => ({
  reference: 'K7P2QX',
  cancelReason: null,
  customer: customer(language),
  departure: {
    id: 9,
    departureDate: '2027-06-12',
    returnDate: '2027-06-16',
    package: { id: 4, title: 'Istanbul City Break', destination: { name: 'Istanbul' } },
  },
  travelers: [{ fullName: 'Rana Test' }],
  totalPrice: '1300.00',
});
const departure = booking('en').departure;

// name -> the arguments for a language
const CASES = {
  confirmed: (l) => [booking(l), { attached: true }],
  receipt: (l) => [booking(l), { amount: '1300.00', method: 'CARD', paidOn: '2027-03-01', transactionId: 'pi_1' }],
  cancelled: (l) => [booking(l), { refundAmount: '1170.00', method: 'CARD' }],
  refunded: (l) => [booking(l), { amount: '1170.00', method: 'CASH' }],
  documentAttached: (l) => [booking(l), { typeLabel: 'E-ticket' }],
  reminder: (l) => [booking(l)],
  reviewRequest: (l) => [booking(l), { reminder: true }],
  reviewReplied: (l) => [booking(l), { reply: 'Thank you <b>' }],
  waitlistOffer: (l) => [{ customer: customer(l), departure, travelers: 2, offerExpiresAt: new Date('2027-03-01T10:00:00Z') }],
  passportExpiring: (l) => [{ customer: customer(l), traveler: { fullName: 'Rana Test', passportLast3: '372', passportExpiry: '2027-09-01' } }],
  savedTripAlert: (l) => [{ customer: customer(l), trip: { id: 4, title: 'Istanbul City Break' }, oldPrice: '650.00', newPrice: '520.00', newDates: ['2027-07-01'], stopUrl: 'https://x.test/stop' }],
};

test('the Arabic list has every customer email, and no other', () => {
  const english = Object.keys(templates).filter((name) => name !== 'whatsapp').sort();
  expect(Object.keys(arabic).sort()).toEqual(english);
  expect(Object.keys(CASES).sort()).toEqual(english);
});

describe.each(Object.entries(CASES))('%s', (name, args) => {
  test('Arabic: right to left, escaped, with the same links as the English one', () => {
    const ar = templates[name](...args('ar'));
    const en = templates[name](...args('en'));
    for (const part of ['subject', 'html', 'text']) expect(ar[part]).toMatch(/[؀-ۿ]/);
    expect(ar.html).toContain('<div dir="rtl" lang="ar">');
    expect(ar.html).not.toContain('<Rana>');
    expect(ar.html).not.toContain('<b>');
    expect(ar.text).not.toMatch(/undefined|null|\b(Hello|your|booking is)\b/);
    const links = (html) => [...new Set([...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]))].sort();
    expect(links(ar.html)).toEqual(links(en.html));
  });

  test('English customers, and customers with no language saved, get the English email', () => {
    expect(templates[name](...args('en')).text).not.toMatch(/[؀-ۿ]/);
    expect(templates[name](...args(undefined))).toEqual(templates[name](...args('en')));
  });
});

test('an Arabic cancellation says what is refunded, or why nothing is', () => {
  const text = (extra, b = {}) => templates.cancelled({ ...booking('ar'), ...b }, extra).text;
  expect(text({ refundAmount: '1170.00', method: 'CARD' })).toContain('إلى البطاقة');
  expect(text({ refundAmount: '0' })).toContain('سياسة الإلغاء');
  expect(text({ refundAmount: '0', byAgency: true }, { cancelReason: 'أُغلق الفندق' })).toContain('أُغلق الفندق');
});
