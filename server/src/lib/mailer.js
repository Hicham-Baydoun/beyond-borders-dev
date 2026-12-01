// The mail connection. Only the M8 outbox calls it: every email (booking and account) is queued there and retried.
// Development: Mailpit on SMTP_HOST:SMTP_PORT, no login (inbox at http://localhost:8025).
// Live site: the Gmail relay when MAIL_RELAY_URL is set (Render's free plan blocks the mail ports, so the site posts
// each email over HTTPS to a Google Apps Script that sends it from the agency's Gmail), otherwise a mail provider
// over SMTP with SMTP_USER and SMTP_PASS (docs/operations/email.md).
// Tests: messages are kept in memory (mailer.sent) instead of being sent.
const fs = require('fs/promises');
const path = require('path');
const nodemailer = require('nodemailer');
const env = require('../config/env');

const sent = [];

// Port 465 speaks TLS from the first byte; the other ports (587, 2525, Mailpit's 1025) switch to TLS with
// STARTTLS when the server offers it.
// Short time limits: sign-up waits for the first try, and a blocked port (Render's free plan blocks 25, 465 and
// 587) would otherwise hold the request for two minutes. The outbox tries again every 10 minutes anyway.
function transportOptions(e = env) {
  const local = e.SMTP_HOST === 'localhost';
  return {
    host: e.SMTP_HOST,
    port: e.SMTP_PORT,
    secure: e.SMTP_PORT === 465,
    ignoreTLS: local,
    // With a login, never send it unencrypted: a server that does not offer STARTTLS is refused.
    requireTLS: Boolean(e.SMTP_USER) && !local,
    ...(e.SMTP_USER && { auth: { user: e.SMTP_USER, pass: e.SMTP_PASS } }),
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  };
}

const CONTENT_TYPES = { '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' };

// "Beyond Borders <bookings@x.com>" gives "Beyond Borders". Gmail always sends from its own address, so through the
// relay only the name of MAIL_FROM is used.
const senderName = (from) => from.match(/^\s*"?([^"<]*?)"?\s*</)?.[1]?.trim() || 'Beyond Borders';

// One email through the Gmail relay (docs/operations/gmail-relay.gs). Throws with the relay's reason when the email
// is not sent; the reason never holds the secret.
async function sendThroughRelay(message, relay = { url: env.MAIL_RELAY_URL, secret: env.MAIL_RELAY_SECRET }, fetchImpl = fetch) {
  const attachments = await Promise.all(
    (message.attachments ?? []).map(async (a) => ({
      filename: a.filename,
      contentType: CONTENT_TYPES[path.extname(a.filename).toLowerCase()] ?? 'application/octet-stream',
      base64: (await fs.readFile(a.path)).toString('base64'),
    })),
  );
  const res = await fetchImpl(relay.url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      secret: relay.secret,
      to: message.to,
      subject: message.subject,
      text: message.text,
      html: message.html,
      name: senderName(message.from),
      attachments,
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const body = await res.text();
  let reply = null;
  try {
    reply = JSON.parse(body);
  } catch {
    // An error page instead of the relay's answer: wrong link, or the deployment is not open to "Anyone".
  }
  if (!res.ok || reply?.ok !== true) {
    throw Object.assign(new Error(reply?.error ?? `HTTP ${res.status}: ${body.slice(0, 200)}`), { code: 'ERELAY' });
  }
}

// Chosen once at startup: the Gmail relay when its link and secret are both set, SMTP otherwise, nothing in tests.
// A link without its secret would fail every email, so SMTP stays in use (the safety check reports it).
function makeDeliver() {
  if (env.NODE_ENV === 'test') return null;
  if (env.MAIL_RELAY_URL && env.MAIL_RELAY_SECRET) return (message) => sendThroughRelay(message);
  const transport = nodemailer.createTransport(transportOptions());
  return (message) => transport.sendMail(message);
}
const deliver = makeDeliver();

// Never throws: a mail failure must not undo a registration. The caller can offer "send a new link".
// attachments: [{ filename, path }] with absolute paths (the outbox resolves them through the storage adapter).
async function send({ to, subject, text, html, attachments }) {
  const message = { from: env.MAIL_FROM, to, subject, text, html, ...(attachments?.length && { attachments }) };
  if (!deliver) {
    sent.push(message);
    return true;
  }
  try {
    await deliver(message);
    return true;
  } catch (err) {
    // The reason ("connect ECONNREFUSED", "Invalid login", "Wrong secret", "fetch failed") never holds a password.
    void require('./sentry').capture('mail', err);
    console.error('Email could not be sent', { to, subject, code: err?.code ?? err?.cause?.code, reason: err?.message });
    return false;
  }
}

module.exports = { send, sent, transportOptions, sendThroughRelay };
