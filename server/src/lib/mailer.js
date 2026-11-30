// The SMTP adapter. Only the M8 outbox calls it: every email (booking and account) is queued there and retried.
// Development: Mailpit on SMTP_HOST:SMTP_PORT (inbox at http://localhost:8025).
// Tests: messages are kept in memory (mailer.sent) instead of being sent.
const nodemailer = require('nodemailer');
const env = require('../config/env');

const sent = [];

const transport =
  env.NODE_ENV === 'test'
    ? null
    : nodemailer.createTransport({ host: env.SMTP_HOST, port: env.SMTP_PORT, secure: false, ignoreTLS: env.SMTP_HOST === 'localhost' });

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
    console.error('Email could not be sent', { to, subject, code: err?.code });
    return false;
  }
}

module.exports = { send, sent };
