const templates = require('../templates');

const booking = (language = 'en') => ({
  reference: 'BB-2027-TEST',
  customer: { fullName: 'Test Customer One', language },
  departure: {
    departureDate: '2027-04-15T00:00:00.000Z',
    returnDate: '2027-04-19T00:00:00.000Z',
    package: { title: 'Dubai Weekend', destination: { name: 'Dubai' } },
  },
  travelers: [{ fullName: 'Test Traveler One' }],
  totalPrice: '720.00',
});

describe('FR-NOT-01 booking confirmation language', () => {
  test('Arabic customer receives an Arabic confirmation with an RTL email body and booking link', () => {
    const message = templates.confirmed(booking('ar'), { attached: false });

    expect(message.subject).toContain('تم تأكيد');
    expect(message.html).toContain('dir="rtl" lang="ar"');
    expect(message.text).toContain('تم تأكيد حجزك');
    expect(message.text).toContain('/bookings/BB-2027-TEST');
  });

  test('English confirmation content stays unchanged for existing customers', () => {
    const message = templates.confirmed(booking(), { attached: true });

    expect(message.subject).toBe('Your Beyond Borders booking BB-2027-TEST is confirmed.');
    expect(message.text).toContain('Your invoice and itinerary are attached.');
  });
});

