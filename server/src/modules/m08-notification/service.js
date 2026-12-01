// M8 Notification: business rules. Other modules call these functions, never the repository.
// FR-NOT-01 confirmation with invoice and itinerary, FR-NOT-02 receipts and cancellation / refund notices,
// FR-NOT-03 new travel documents, FR-NOT-04 reminder 3 days before departure. All through the outbox (Table 27):
//
// - queue() saves the email, then tries to send it at once. A failure never fails the booking or payment.
// - The M12 job "retry-emails" (every 10 minutes) calls sendDue(): failed emails are tried again every 10 minutes;
//   when a try fails after `retryUntil` (24 hours after queuing), the email is FAILED and an admin can resend it.
// - One email per event: each has a dedupe key ("receipt:<paymentId>"), so a replayed event sends nothing new.
// - Account emails from M1 (NOT-05) carry a one-time link: retries stop when it expires, and the body (the link) is
//   wiped from the table once the email is sent or given up, so the database never keeps a working link.
const clock = require('../../lib/clock');
const mailer = require('../../lib/mailer');
const storage = require('../../adapters/storage');
const { agencyToday, agencyDayStart, addDays } = require('../../lib/agencyTime');
const { Events, on } = require('../../lib/eventBus');
const { conflict, notFound } = require('../../lib/errors');
const templates = require('./templates');
const repo = require('./repository');

// Loaded on first use: these modules load this one through the module registry.
const bookings = () => require('../m04-booking/service');
const documents = () => require('../m06-documents/service');
const reviews = () => require('../m09-reviews/service');
const admin = () => require('../m11-admin/service');
const accounts = () => require('../m01-accounts/service');
const catalog = () => require('../m02-catalog/service');

const RETRY_MINUTES = 10;
const RETRY_HOURS = 24;
const REMINDER_DAYS = 3;
const MINUTE = 60_000;
// 24 hours from now: when retries stop (Table 27). Also the new window after an admin's Resend.
const retryWindowEnd = (now) => new Date(now.getTime() + RETRY_HOURS * 60 * MINUTE);

const MSG = {
  notFound: 'We could not find this email. Refresh the list and try again.',
  notFailed: 'Only failed emails can be sent again; this one is still being tried or was sent.',
  smtp: 'The mail server did not accept the message.',
  oneTimeLink: 'This email held a one-time link and cannot be sent again. Ask the person to request a new link.',
  testAddress: 'Not sent: a test address (.test), which can never receive mail.',
};

// Reserved test domains (RFC 2606, RFC 6761): no mail can ever arrive there. The testers' accounts use bbtravel.test.
const isTestAddress = (address) => /@[^@\s]+\.(test|example|invalid|localhost)$/i.test(String(address).trim());

const WIPED = '<p>[Removed: this email held a one-time link.]</p>';
const wipe = (row) => (row.linkExpiresAt ? { bodyHtml: WIPED, bodyText: null } : {});

// ---------- The outbox ----------

// One send attempt. Never throws: the outcome is saved on the row.
async function trySend(row) {
  const now = clock.now();
  if (!(await repo.claim(row.id, now, new Date(now.getTime() + RETRY_MINUTES * MINUTE)))) return repo.findById(row.id);
  if (row.linkExpiresAt && row.linkExpiresAt <= now) {
    return repo.update(row.id, { status: 'FAILED', lastError: MSG.oneTimeLink, ...wipe(row) });
  }
  // On the live site an email to a test account is recorded, never sent: it would bounce into the agency's inbox and
  // use the day's limit. Development still sends it, to Mailpit.
  if (require('../../config/env').NODE_ENV === 'production' && isTestAddress(row.recipient)) {
    return repo.update(row.id, { status: 'SENT', sentAt: now, attempts: row.attempts + 1, lastError: MSG.testAddress, ...wipe(row) });
  }
  const day = agencyToday();
  const limit = require('../../config/env').MAIL_DAILY_LIMIT;
  const reserved = await repo.reserve(day, limit);
  if (reserved === null) {
    const tomorrow = agencyDayStart(addDays(day, 1));
    return repo.update(row.id, { nextTryAt: row.linkExpiresAt && row.linkExpiresAt < tomorrow ? row.linkExpiresAt : tomorrow });
  }
  let ok;
  try {
    const attachments = (row.attachments ?? []).map((a) => ({ filename: a.filename, path: storage.resolve(a.path) }));
    ok = await mailer.send({ to: row.recipient, subject: row.subject, html: row.bodyHtml, text: row.bodyText ?? undefined, attachments });
  } catch (err) {
    console.error(`Email ${row.id} could not be prepared:`, err.message);
    ok = false;
  }
  const attempts = row.attempts + 1;
  if (!ok) await repo.release(day);
  if (ok && reserved >= Math.ceil(limit * 0.8)) {
    // The email is already sent: a failed alert must never put it back in the queue (it would be sent twice).
    await require('../m11-admin/alerts')
      .mailBudgetAlert(day, reserved, limit)
      .catch((err) => console.error('Mail budget alert could not be saved', { code: err?.code }));
  }
  if (ok) return repo.update(row.id, { status: 'SENT', sentAt: now, attempts, lastError: null, ...wipe(row) });
  const gaveUp = now >= row.retryUntil;
  return repo.update(row.id, { attempts, lastError: MSG.smtp, ...(gaveUp && { status: 'FAILED', ...wipe(row) }) });
}

// Returns the saved email (with its status after the first try), or null when its dedupe key was already used.
// linkExpiresAt: for an email holding a one-time link (account emails); never put the token in the dedupe key.
async function queue({ to, subject, html, text = null, attachments = [], dedupeKey = null, linkExpiresAt = null }) {
  const now = clock.now();
  const window = retryWindowEnd(now);
  const row = await repo.create({
    recipient: to,
    subject,
    bodyHtml: html,
    bodyText: text,
    attachments: attachments.length ? attachments : undefined,
    dedupeKey,
    linkExpiresAt,
    nextTryAt: now,
    retryUntil: linkExpiresAt && linkExpiresAt < window ? linkExpiresAt : window,
    createdAt: now,
  });
  return row ? trySend(row) : null;
}

// M12 "retry-emails": every email whose next try is due.
async function sendDue() {
  const rows = await repo.findDue(clock.now());
  const result = { sent: 0, waiting: 0, failed: 0 };
  for (const row of rows) {
    const after = await trySend(row);
    result[after.status === 'SENT' ? 'sent' : after.status === 'FAILED' ? 'failed' : 'waiting'] += 1;
  }
  return result;
}

const listEmails = ({ status } = {}) => repo.list({ status });

// An admin's "Resend" (FR-NOT-01): a FAILED email goes back to WAITING with a new 24-hour window.
async function resend(id) {
  const row = await repo.findById(id);
  if (!row) throw notFound(MSG.notFound);
  if (row.status !== 'FAILED') throw conflict(MSG.notFailed);
  if (row.linkExpiresAt) throw conflict(MSG.oneTimeLink);
  const now = clock.now();
  const waiting = await repo.update(id, { status: 'WAITING', nextTryAt: now, retryUntil: retryWindowEnd(now) });
  return trySend(waiting);
}

// ---------- What each event sends ----------

// b: the booking's documentData(), when the handler already loaded it.
const toCustomer = async (bookingId, dedupeKey, make, attachments, b = null) => {
  b ??= await bookings().documentData(bookingId);
  if (!b) return null;
  return queue({ to: b.customer.email, ...make(b), attachments, dedupeKey });
};

const handlers = {
  // FR-NOT-01: with the invoice and itinerary attached (generated by M6). If they can't be made, the email still
  // goes, pointing to the booking page.
  [Events.BOOKING_CONFIRMED]: async ({ bookingId }) => {
    const b = await bookings().documentData(bookingId);
    if (!b) return null;
    const files = await documents()
      .ensureBookingDocuments(bookingId, b)
      .catch((err) => {
        console.error(`Documents for booking ${bookingId} could not be created:`, err.message);
        return [];
      });
    return toCustomer(bookingId, `confirmed:${bookingId}`, (data) => templates.confirmed(data, { attached: files.length > 0 }), files, b);
  },

  // FR-NOT-02: one receipt per payment.
  [Events.PAYMENT_RECEIVED]: ({ bookingId, paymentId }) =>
    toCustomer(bookingId, `receipt:${paymentId}`, (b) => templates.receipt(b, b.payments.find((p) => p.id === paymentId) ?? {})),

  // FR-NOT-02 and FR-CAT-05 (byAgency: the agency cancelled the departure, 100% refund).
  [Events.BOOKING_CANCELLED]: ({ bookingId, refundAmount = '0', byAgency = false }) =>
    toCustomer(bookingId, `cancelled:${bookingId}`, (b) =>
      templates.cancelled(b, { refundAmount, byAgency, method: [...b.payments].reverse().find((p) => p.type === 'PAYMENT')?.method }),
    ),

  [Events.REFUND_COMPLETED]: ({ bookingId, paymentId }) =>
    toCustomer(bookingId, `refund:${paymentId}`, (b) => templates.refunded(b, b.payments.find((p) => p.id === paymentId) ?? { amount: 0 })),

  // ENH-01 (KAN-106): the places are held for this customer; one email per offer. It stops at the offer's end
  // (linkExpiresAt): never "places held for you" after they were given to the next person.
  [Events.WAITLIST_OFFERED]: async ({ entryId, customerId, departureId, travelers, offerExpiresAt }) => {
    const [customer, departure] = await Promise.all([accounts().getCustomer(customerId), catalog().getDeparture(departureId)]);
    if (!customer || !departure) return null;
    return queue({
      to: customer.email,
      ...templates.waitlistOffer({ customer, departure, travelers, offerExpiresAt }),
      dedupeKey: `waitlist-offer:${entryId}`,
      linkExpiresAt: new Date(offerExpiresAt),
    });
  },

  // ENH-06 (KAN-111): the payment link an agent asked for (M5 builds it; the token never travels in the event).
  [Events.PAYMENT_LINK_REQUESTED]: (payload) => require('../m05-payment/paymentLink').emailLink(payload),

  // ENH-09 (KAN-114): the day after the return (FR-BKG-09 completes the booking), "How was your trip?" with five
  // star links. Once per booking, even if the completion job runs twice; none when it is already reviewed or an
  // administrator turned review emails off.
  [Events.BOOKING_COMPLETED]: async ({ bookingId }) => {
    if (!(await reviewEmailsWanted(bookingId))) return null;
    return toCustomer(bookingId, `review-request:${bookingId}`, (b) => templates.reviewRequest(b));
  },

  // ENH-10 (KAN-115): once per review; an edited reply sends nothing (dedupe key and a separate event).
  [Events.REVIEW_REPLIED]: async ({ bookingId, reviewId }) => {
    const review = await reviews().replyOf(reviewId);
    if (!review?.reply) return null;
    return toCustomer(bookingId, `review-reply:${reviewId}`, (b) => templates.reviewReplied(b, review));
  },

  // FR-NOT-03: only after a successful upload (M6 emits nothing for a refused file).
  [Events.DOCUMENT_ATTACHED]: ({ bookingId, documentId, docType }) =>
    toCustomer(bookingId, `document:${documentId}`, (b) => templates.documentAttached(b, { typeLabel: documents().TYPE_LABEL[docType] ?? 'Document' })),
};

function listen() {
  for (const [event, handler] of Object.entries(handlers)) on(event, handler);
}

// ENH-09: the setting is on and the booking has no review yet.
async function reviewEmailsWanted(bookingId) {
  if (!(await admin().getSettings()).reviewEmails) return false;
  return !(await reviews().hasReview(bookingId));
}

// ENH-09, M12 "review-reminders" (daily): one reminder 7 days after the request when there is still no review, and
// never more (dedupe key per booking). Requests older than 30 days are left alone.
const REVIEW_REMINDER_DAYS = 7;
async function sendReviewReminders() {
  const now = clock.now();
  const day = 86_400_000;
  const due = await repo.reviewRequestsWithoutReminder(new Date(now.getTime() - 30 * day), new Date(now.getTime() - REVIEW_REMINDER_DAYS * day));
  let queued = 0;
  for (const { key } of due) {
    const bookingId = Number(key.slice('review-request:'.length));
    if (!(await reviewEmailsWanted(bookingId))) continue;
    if (await toCustomer(bookingId, `review-reminder:${bookingId}`, (b) => templates.reviewRequest(b, { reminder: true }))) queued += 1;
  }
  return { queued };
}

// FR-NOT-04, M12 "send-reminders" (daily 08:00): confirmed bookings leaving in 3 days. Running twice the same day
// sends nothing more (dedupe key per booking).
async function sendDepartureReminders() {
  const leaving = await bookings().confirmedDepartingOn(addDays(agencyToday(), REMINDER_DAYS));
  let queued = 0;
  for (const b of leaving) if (await toCustomer(b.id, `reminder:${b.id}`, templates.reminder)) queued += 1;
  return { queued };
}

const countFailed = () => repo.countFailed();

module.exports = { sendReviewReminders, countFailed, queue, sendDue, listEmails, resend, sendDepartureReminders, listen, handlers, RETRY_MINUTES, RETRY_HOURS };
