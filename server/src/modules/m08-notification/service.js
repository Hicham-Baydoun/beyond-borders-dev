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
// - ENH-12 (KAN-117): customers who opted in also get WhatsApp copies of the most useful messages (confirmation,
//   payment link, reminder, new documents). They are outbox rows with channel WHATSAPP: same retries and dedupe keys
//   ("wa:" + the email's key), outside the email limit.
const clock = require('../../lib/clock');
const mailer = require('../../lib/mailer');
const whatsapp = require('../../adapters/whatsapp');
const { isReservedTestAddress } = require('../../lib/testAddress');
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
const customers = () => require('../m07-customers/service');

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
  testAddress: 'not sent: test address',
  whatsapp: 'WhatsApp did not accept the message.',
  whatsappOff: 'Not sent: WhatsApp was switched off on the site.',
  whatsappOptOut: 'Not sent: the customer turned WhatsApp updates off.',
  whatsappNumber: 'Not sent: the customer has no phone number WhatsApp can use.',
  whatsappNewNumber: "Not sent: the customer's phone number changed after this message was queued.",
  optedOut: 'The customer has WhatsApp updates turned off, so this message cannot be sent again.',
  savedTripOff: 'Not sent: the customer turned the alerts for this trip off.',
  savedTripStopped: 'This alert was stopped when the customer turned the trip\x27s alerts off, so it cannot be sent again.',
  stoppedByOptOut: 'This message was stopped when the customer turned WhatsApp updates off, so it cannot be sent again.',
  newNumber: "The customer's phone number changed after this message was queued, so it cannot be sent again.",
  whatsappOffResend: 'WhatsApp is switched off on the site. Switch it on before sending this message again.',
};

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
  if (row.channel === 'WHATSAPP') return sendWhatsApp(row, now);
  const env = require('../../config/env');
  // OPS-02: on the live site, an email to a reserved test domain (.test, .example, .invalid, .localhost) can never
  // arrive. It is recorded as handled, never given to the mailer, and never counted against MAIL_DAILY_LIMIT.
  if (env.NODE_ENV === 'production' && isReservedTestAddress(row.recipient)) {
    return repo.update(row.id, { status: 'SENT', lastError: MSG.testAddress, ...wipe(row) });
  }
  const day = agencyToday();
  const limit = env.MAIL_DAILY_LIMIT;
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
  return recordTry(row, now, attempts, ok, MSG.smtp);
}

// SENT, or the next try (FAILED once retryUntil has passed). A one-time link is wiped from the row either way.
function recordTry(row, now, attempts, ok, failure) {
  const save = row.channel === 'WHATSAPP' ? repo.updateIfWaiting : repo.update;
  if (ok) return save(row.id, { status: 'SENT', sentAt: now, attempts, lastError: null, ...wipe(row) });
  const gaveUp = now >= row.retryUntil;
  return save(row.id, { attempts, lastError: failure, ...(gaveUp && { status: 'FAILED', ...wipe(row) }) });
}

// ENH-12: a WhatsApp row (template name in subject, parameters in bodyText). Not counted in the email limit.
// The customer's consent and number are read again here: an opt-out or a new number since queuing counts.
async function sendWhatsApp(row, now) {
  const stop = (lastError) => repo.updateIfWaiting(row.id, { status: 'FAILED', lastError, ...wipe(row) });
  // Switched off (or its keys removed) while the message waited: nothing more goes to WhatsApp.
  if (!whatsapp.isConfigured()) return stop(MSG.whatsappOff);
  let ok;
  try {
    const contact = row.customerId ? await accounts().whatsappContact(row.customerId) : null;
    if (!contact?.optIn) return stop(MSG.whatsappOptOut);
    const to = whatsapp.internationalNumber(contact.phone);
    if (!to) return stop(MSG.whatsappNumber);
    // A message is only ever sent to the number it was written for: never redirected to a new one.
    if (to !== row.recipient) return stop(MSG.whatsappNewNumber);
    ok = await whatsapp.send({ to, template: row.subject, params: JSON.parse(row.bodyText ?? '[]') });
  } catch (err) {
    console.error(`WhatsApp message ${row.id} could not be prepared:`, err.message);
    ok = false;
  }
  return recordTry(row, now, row.attempts + 1, ok, MSG.whatsapp);
}

// Returns the saved email (with its status after the first try), or null when its dedupe key was already used.
// linkExpiresAt: for an email holding a one-time link (account emails); never put the token in the dedupe key.
// limitLinks: false for an email that expires but holds no one-time link (a waiting-list offer, ENH-01).
async function queue({ to, subject, html, text = null, attachments = [], dedupeKey = null, linkExpiresAt = null, channel = 'EMAIL', customerId = null, limitLinks = true }) {
  const now = clock.now();
  const window = retryWindowEnd(now);
  const row = await repo.create({
    channel,
    customerId,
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
  }, { limitLinks });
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

const listEmails = ({ status, channel } = {}) => repo.list({ status, channel });

// ENH-12: the WhatsApp copy of a customer message, when WhatsApp is on and the customer opted in. message: a
// templates.whatsapp result. Its dedupe key is the email's with "wa:" in front, so each channel is sent once.
async function whatsappToCustomer(customer, dedupeKey, message, linkExpiresAt = null) {
  if (!whatsapp.isConfigured() || !customer?.whatsappOptIn) return null;
  const to = whatsapp.internationalNumber(customer.phone);
  if (!to) return null;
  // Never throws: a WhatsApp problem must not stop what follows the email (the payment link's "sent" note, the next
  // customer's departure reminder).
  return queue({
    channel: 'WHATSAPP',
    customerId: customer.id,
    to,
    subject: message.template,
    text: JSON.stringify(message.params),
    html: message.preview,
    dedupeKey: dedupeKey ? `wa:${dedupeKey}` : null,
    linkExpiresAt,
  }).catch((err) => {
    console.error('WhatsApp message could not be queued', { template: message.template, code: err?.code });
    return null;
  });
}

// ENH-12 with ENH-06 (KAN-111): the payment link M5 just emailed, on WhatsApp too. It stops when the link expires.
const whatsappPaymentLink = ({ customer, reference, amount, until, link, expiresAt }) =>
  whatsappToCustomer(customer, null, templates.whatsapp.paymentLink({ customer, reference, amount, until, link }), expiresAt);

// ENH-08 (KAN-113), for M7: a saved trip got cheaper or has new dates. At most one email per customer, trip and
// week (week: the agency date of that week's Monday) whatever the reason: the dedupe key refuses a second one.
// Returns the queued email, or null when this week's alert was already sent.
const savedTripAlert = ({ customer, trip, oldPrice, newPrice, newDates, stopUrl, week }) =>
  queue({
    to: customer.email,
    customerId: customer.id,
    ...templates.savedTripAlert({ customer, trip, oldPrice, newPrice, newDates, stopUrl }),
    dedupeKey: `saved-trip:${customer.id}:${trip.id}:${week}`,
  });

// ENH-08: the customer turned a saved trip's alerts off (or unsaved it): its alert emails not sent yet stop. A message
// being sent at that moment keeps SENT (the status is part of the update's condition).
const stopSavedTripAlerts = (customerId, packageId) =>
  repo.stopWaiting(`saved-trip:${customerId}:${packageId}:`, { status: 'FAILED', lastError: MSG.savedTripOff });

// ENH-12: a customer who turns WhatsApp updates off (or whose number changes) gets nothing more there. Their messages
// not sent yet, waiting or failed, show why at once; sending and Resend check the consent again anyway.
async function stopWhatsApp(customerId) {
  // Only rows still unsent when the update runs: a message Meta accepted a moment ago stays SENT.
  return repo.stopUnsentWhatsApp(customerId, { status: 'FAILED', lastError: MSG.whatsappOptOut }, { bodyHtml: WIPED, bodyText: null });
}

// An admin's "Resend" (FR-NOT-01): a FAILED email goes back to WAITING with a new 24-hour window.
async function resend(id) {
  const row = await repo.findById(id);
  if (!row) throw notFound(MSG.notFound);
  if (row.status !== 'FAILED') throw conflict(MSG.notFailed);
  if (row.linkExpiresAt) throw conflict(MSG.oneTimeLink);
  if (row.lastError === MSG.savedTripOff) throw conflict(MSG.savedTripStopped); // ENH-08: the customer said no
  if (row.channel === 'WHATSAPP') {
    if (!whatsapp.isConfigured()) throw conflict(MSG.whatsappOffResend);
    // A message stopped by an opt-out stays stopped, even if the customer opts in again later.
    if (row.lastError === MSG.whatsappOptOut) throw conflict(MSG.stoppedByOptOut);
    const contact = row.customerId ? await accounts().whatsappContact(row.customerId) : null;
    if (!contact?.optIn) throw conflict(MSG.optedOut);
    if (whatsapp.internationalNumber(contact.phone) !== row.recipient) throw conflict(MSG.newNumber);
  }
  const now = clock.now();
  const data = { status: 'WAITING', nextTryAt: now, retryUntil: retryWindowEnd(now) };
  let waiting;
  if (row.channel === 'WHATSAPP') {
    const { count } = await repo.requeueWhatsAppIfResendable(id, data, MSG.whatsappOptOut);
    if (!count) {
      const current = await repo.findById(id);
      if (current?.lastError === MSG.whatsappOptOut) throw conflict(MSG.stoppedByOptOut);
      throw conflict(MSG.notFailed);
    }
    waiting = await repo.findById(id);
  } else {
    waiting = await repo.update(id, data);
  }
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
    const email = await toCustomer(bookingId, `confirmed:${bookingId}`, (data) => templates.confirmed(data, { attached: files.length > 0 }), files, b);
    await whatsappToCustomer(b.customer, `confirmed:${bookingId}`, templates.whatsapp.bookingConfirmed(b)); // ENH-12
    return email;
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
      limitLinks: false, // no one-time link inside: never held back by the link limit
    });
  },

  // ENH-06 (KAN-111): the payment link an agent asked for (M5 builds it; the token never travels in the event).
  [Events.PAYMENT_LINK_REQUESTED]: (payload) => require('../m05-payment/service').emailPaymentLink(payload),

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
  [Events.DOCUMENT_ATTACHED]: async ({ bookingId, documentId, docType }) => {
    const b = await bookings().documentData(bookingId);
    if (!b) return null;
    const typeLabel = documents().TYPE_LABEL[docType] ?? 'Document';
    const email = await toCustomer(bookingId, `document:${documentId}`, (data) => templates.documentAttached(data, { typeLabel }), undefined, b);
    await whatsappToCustomer(b.customer, `document:${documentId}`, templates.whatsapp.travelDocuments(b, { typeLabel })); // ENH-12
    return email;
  },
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
  const optedIn = [];
  for (const { id } of leaving) {
    const b = await bookings().documentData(id);
    if (!b) continue;
    if (await toCustomer(id, `reminder:${id}`, templates.reminder, undefined, b)) queued += 1;
    if (b.customer.whatsappOptIn) optedIn.push(b);
  }
  // ENH-12: the WhatsApp copies after every email, so a slow answer from Meta never delays another customer's email.
  for (const b of optedIn) await whatsappToCustomer(b.customer, `reminder:${b.id}`, templates.whatsapp.departureReminder(b));
  return { queued };
}

// ENH-07 (KAN-112), M12 "passport-reminders" (daily): a saved passport expires within 6 months. One email per
// passport: M7 marks it, and the dedupe key stops a second one if the job runs twice. The key holds the saved row's
// updatedAt: the job picks a passport again only after its number or expiry changed (M7 clears the mark), and that
// edit changes updatedAt, so a renewed passport gets its own reminder even with the same last 3 characters and
// expiry. The passport number itself never goes in the key. Closed accounts get nothing.
async function sendPassportReminders() {
  const due = await customers().passportsToRemind();
  const contacts = await accounts().customersByIds([...new Set(due.map((p) => p.customerId))]);
  let queued = 0;
  for (const traveler of due) {
    const customer = contacts.get(traveler.customerId);
    if (customer?.status === 'ACTIVE') { // a closed (deleted) account is DEACTIVATED
      const sent = await queue({
        to: customer.email,
        ...templates.passportExpiring({ customer, traveler }),
        dedupeKey: `passport-expiry:${traveler.id}:${traveler.passportLast3}:${traveler.passportExpiry}:${new Date(traveler.updatedAt).getTime()}`,
        customerId: customer.id,
      });
      if (sent) queued += 1;
    }
    await customers().markPassportReminded(traveler);
  }
  return { queued };
}

const countFailed = () => repo.countFailed();

module.exports = {
  sendReviewReminders,
  sendPassportReminders,
  countFailed,
  queue,
  whatsappPaymentLink,
  savedTripAlert, // ENH-08
  stopSavedTripAlerts,
  stopWhatsApp,
  whatsappAvailable: () => whatsapp.isConfigured(),
  sendDue,
  listEmails,
  resend,
  sendDepartureReminders,
  listen,
  handlers,
  RETRY_MINUTES,
  RETRY_HOURS,
};
