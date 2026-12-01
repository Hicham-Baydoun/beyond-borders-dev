// The SMTP adapter. Only the M8 outbox calls it: every email (booking and account) is queued there and retried.
// Development: Mailpit on SMTP_HOST:SMTP_PORT, no login (inbox at http://localhost:8025).
// Live site: a real mail provider, which always asks for SMTP_USER and SMTP_PASS (docs/operations/email.md).
// Tests: messages are kept in memory (mailer.sent) instead of being sent.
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

const transport = env.NODE_ENV === 'test' ? null : nodemailer.createTransport(transportOptions());

// Never throws: a mail failure must not undo a registration. The caller can offer "send a new link".
// attachments: [{ filename, path }] with absolute paths (the outbox resolves them through the storage adapter).
async function send({ to, subject, text, html, attachments }) {
  const message = { from: env.MAIL_FROM, to, subject, text, html, ...(attachments?.length && { attachments }) };
  if (!transport) {
    sent.push(message);
    return true;
  }
  try {
    await transport.sendMail(message);
    return true;
  } catch (err) {
    // The reason ("connect ECONNREFUSED", "Invalid login", "sender not verified") never holds the password.
    void require('./sentry').capture('mail', err);
    console.error('Email could not be sent', { to, subject, code: err?.code, reason: err?.message });
    return false;
  }
}

module.exports = { send, sent, transportOptions };
