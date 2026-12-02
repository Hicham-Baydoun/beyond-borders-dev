const { confirmed } = require('../templates');
const { formatUsd, formatLongDate } = require('../../../lib/format');

test('Arabic booking confirmations localize dates, currency, direction and escape customer text', () => {
  const booking = {
    reference: 'BB-TEST1',
    totalPrice: '720.00',
    customer: { fullName: '<Sample Traveler>', language: 'ar' },
    travelers: [{ fullName: '<Sample Traveler>' }],
    departure: {
      departureDate: '2030-04-01',
      returnDate: '2030-04-08',
      package: { title: 'Sample Coastal Trip' },
    },
  };

  const message = confirmed(booking, { attached: false });

  expect(message.subject).toContain('بيوند بوردرز');
  expect(message.html).toContain('<div dir="rtl" lang="ar">');
  expect(message.html).toContain('&lt;Sample Traveler&gt;');
  expect(message.text).toContain(formatLongDate('2030-04-01', 'ar-LB'));
  expect(message.text).toContain(formatUsd('720.00', 'ar-LB'));
  expect(message.text).toContain('خطة الرحلة');
  expect(message.html).not.toContain('<Sample Traveler>');
  expect(message.text).toMatch(/من .+ إلى /); // the date range is Arabic too, never "... to ..."
  expect(message.text).not.toMatch(/ to /);
});

