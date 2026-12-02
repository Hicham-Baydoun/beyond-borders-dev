// ENH-12 (KAN-117): the WhatsApp adapter (no network: a fake fetch) and the privacy of the WhatsApp templates.
const crypto = require('crypto');
const { internationalNumber, requestBody, sendThroughCloudApi } = require('../../src/adapters/whatsapp');
const templates = require('../../src/modules/m08-notification/templates');

test('phone numbers become international digits; numbers without a country code are Lebanese', () => {
  expect(internationalNumber('+961 70 123 456')).toBe('96170123456');
  expect(internationalNumber('00961 3 123 456')).toBe('9613123456');
  expect(internationalNumber('70 123 456')).toBe('96170123456');
  expect(internationalNumber('03 123 456')).toBe('9613123456');
  expect(internationalNumber('961 70 123 456')).toBe('96170123456');
  expect(internationalNumber('+44 20 7946 0958')).toBe('442079460958');
  // With "+" or "00" the country code is there already, even for short numbers (Greenland: 6 digits after 299).
  expect(internationalNumber('+299 55 52 99')).toBe('299555299');
  expect(internationalNumber('00299 555299')).toBe('299555299');
  expect(internationalNumber('+12')).toBeNull();
  expect(internationalNumber('+0 70 123 456')).toBeNull();
  expect(internationalNumber('12')).toBeNull();
  expect(internationalNumber(null)).toBeNull();
});

test('a message is an approved template with its parameters in order, in the configured language', () => {
  expect(requestBody({ to: '96170123456', template: 'booking_confirmed', params: ['Rana', 'K7P2QX'] }, { WHATSAPP_TEMPLATE_LANGUAGE: 'en' })).toEqual({
    messaging_product: 'whatsapp',
    to: '96170123456',
    type: 'template',
    template: {
      name: 'booking_confirmed',
      language: { code: 'en' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: 'Rana' }, { type: 'text', text: 'K7P2QX' }] }],
    },
  });
});

test("it posts to Meta's Cloud API with the token, and a refusal is an error with Meta's reason", async () => {
  // Made at run time: a fixed sample token looks like a leaked key to the secret scanner.
  const e = { WHATSAPP_TOKEN: crypto.randomBytes(16).toString('hex'), WHATSAPP_PHONE_NUMBER_ID: '1234567890', WHATSAPP_TEMPLATE_LANGUAGE: 'en' };
  const message = { to: '96170123456', template: 'booking_confirmed', params: ['Rana'] };
  const calls = [];
  await sendThroughCloudApi(message, e, async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => '{}' };
  });
  expect(calls[0].url).toBe('https://graph.facebook.com/v21.0/1234567890/messages');
  expect(calls[0].init.headers.Authorization).toBe(`Bearer ${e.WHATSAPP_TOKEN}`);

  const refused = async () => ({ ok: false, status: 400, text: async () => JSON.stringify({ error: { message: 'Template name does not exist in the translation' } }) });
  await expect(sendThroughCloudApi(message, e, refused)).rejects.toMatchObject({ code: 'EWHATSAPP', message: 'Template name does not exist in the translation' });
  const page = async () => ({ ok: false, status: 502, text: async () => '<html>Bad gateway</html>' });
  await expect(sendThroughCloudApi(message, e, page)).rejects.toThrow('HTTP 502');
});

test('no WhatsApp template carries a passport number, a date of birth or a file', () => {
  const b = {
    reference: 'K7P2QX',
    totalPrice: '890.00',
    customer: { fullName: 'Rana Khoury', phone: '+961 70 123 456' },
    travelers: [{ fullName: 'Rana Khoury', dateOfBirth: '1990-04-02', passportNo: 'LR1048372', passportLast3: '372' }],
    departure: { departureDate: '2027-06-12', returnDate: '2027-06-16', package: { id: 3, title: 'Istanbul in spring', destination: { name: 'Istanbul' } } },
  };
  const messages = [
    templates.whatsapp.bookingConfirmed(b),
    templates.whatsapp.departureReminder(b),
    templates.whatsapp.travelDocuments(b, { typeLabel: 'E-ticket' }),
    templates.whatsapp.paymentLink({ customer: b.customer, reference: b.reference, amount: '890.00', until: 'Fri 11 Jun, 10:00', link: 'https://bbtravel.example/pay/abc' }),
  ];
  for (const m of messages) {
    expect(JSON.stringify(m)).not.toMatch(/LR1048372|1990-04-02|passport/i);
    expect(m).not.toHaveProperty('attachments');
    expect(m.params.every((p) => typeof p === 'string' && p.length > 0)).toBe(true);
  }
});
