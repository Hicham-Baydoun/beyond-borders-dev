// The mail connection (lib/mailer.js). No network: the options handed to nodemailer, and the Gmail relay's request
// checked with a fake fetch.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { transportOptions, sendThroughRelay } = require('../../src/lib/mailer');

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

describe('Gmail relay (Render free plan)', () => {
  // Made at run time: a fixed sample value looks like a leaked key to the secret scanner (gitleaks in CI).
  const relay = { url: 'https://script.google.com/macros/s/abc/exec', secret: crypto.randomBytes(16).toString('hex') };
  const message = { from: 'Beyond Borders <no-reply@bbtravel.test>', to: 'customer@example.com', subject: 'Hello', text: 'Hi', html: '<p>Hi</p>' };

  // Records each request and answers with this status and body, like the Apps Script web app.
  function fakeRelay(status, body) {
    const calls = [];
    const relayFetch = async (url, init) => {
      calls.push({ url, init, payload: JSON.parse(init.body) });
      return { ok: status >= 200 && status < 300, status, text: async () => body };
    };
    return Object.assign(relayFetch, { calls });
  }

  test('posts the email with the secret and the sender name; resolves when the relay says ok', async () => {
    const relayFetch = fakeRelay(200, '{"ok":true}');
    await sendThroughRelay(message, relay, relayFetch);
    expect(relayFetch.calls).toHaveLength(1);
    const { url, init, payload } = relayFetch.calls[0];
    expect(url).toBe(relay.url);
    expect(init.method).toBe('POST');
    expect(payload).toEqual({
      secret: relay.secret, to: 'customer@example.com', subject: 'Hello', text: 'Hi', html: '<p>Hi</p>', name: 'Beyond Borders', attachments: [],
    });
  });

  test('attachments travel as base64 with their type (the invoice PDF)', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-'));
    const file = path.join(dir, 'invoice.pdf');
    fs.writeFileSync(file, '%PDF-1.4 test');
    const relayFetch = fakeRelay(200, '{"ok":true}');
    try {
      await sendThroughRelay({ ...message, attachments: [{ filename: 'invoice.pdf', path: file }] }, relay, relayFetch);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    expect(relayFetch.calls[0].payload.attachments).toEqual([
      { filename: 'invoice.pdf', contentType: 'application/pdf', base64: Buffer.from('%PDF-1.4 test').toString('base64') },
    ]);
  });

  test("the relay's refusal is an error with its reason (outbox retries, log says why)", async () => {
    await expect(sendThroughRelay(message, relay, fakeRelay(200, '{"ok":false,"error":"Wrong secret"}'))).rejects.toMatchObject({
      code: 'ERELAY',
      message: 'Wrong secret',
    });
  });

  test('an error page instead of the relay (wrong link, deployment not open to Anyone) is an error with the status', async () => {
    await expect(sendThroughRelay(message, relay, fakeRelay(404, '<html>Not Found</html>'))).rejects.toMatchObject({
      code: 'ERELAY',
      message: 'HTTP 404: <html>Not Found</html>',
    });
    await expect(sendThroughRelay(message, relay, fakeRelay(200, '<html>Sign in</html>'))).rejects.toThrow('HTTP 200: <html>Sign in</html>');
  });

  test('the sender name comes from MAIL_FROM (Gmail always sends from its own address)', async () => {
    for (const [from, name] of [['"Beyond Borders Travel" <a@b.c>', 'Beyond Borders Travel'], ['a@b.c', 'Beyond Borders']]) {
      const relayFetch = fakeRelay(200, '{"ok":true}');
      await sendThroughRelay({ ...message, from }, relay, relayFetch);
      expect(relayFetch.calls[0].payload.name).toBe(name);
    }
  });
});
