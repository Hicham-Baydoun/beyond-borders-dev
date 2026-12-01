// The mail server connection (lib/mailer.js). No network: only the options handed to nodemailer.
const { transportOptions } = require('../../src/lib/mailer');

const mailpit = { SMTP_HOST: 'localhost', SMTP_PORT: 1025 };
const brevo = { SMTP_HOST: 'smtp-relay.brevo.com', SMTP_PORT: 2525, SMTP_USER: 'a1b2c3@smtp-brevo.com', SMTP_PASS: 'xsmtpsib-key' };

test('Mailpit in development: no login and no TLS', () => {
  const o = transportOptions(mailpit);
  expect(o).toMatchObject({ host: 'localhost', port: 1025, secure: false, ignoreTLS: true, requireTLS: false });
  expect(o.auth).toBeUndefined();
});

test('a real provider gets its login, and STARTTLS (required, so the password never travels in clear) on ports other than 465', () => {
  const o = transportOptions(brevo);
  expect(o).toMatchObject({ host: 'smtp-relay.brevo.com', port: 2525, secure: false, ignoreTLS: false, requireTLS: true });
  expect(o.auth).toEqual({ user: 'a1b2c3@smtp-brevo.com', pass: 'xsmtpsib-key' });
});

test('port 465 uses TLS from the start (Gmail and others)', () => {
  expect(transportOptions({ ...brevo, SMTP_HOST: 'smtp.gmail.com', SMTP_PORT: 465 }).secure).toBe(true);
});

test('a blocked port fails within seconds, not minutes: sign-up waits for the first try', () => {
  const o = transportOptions(brevo);
  for (const limit of ['connectionTimeout', 'greetingTimeout', 'socketTimeout']) expect(o[limit]).toBeLessThanOrEqual(20_000);
});
