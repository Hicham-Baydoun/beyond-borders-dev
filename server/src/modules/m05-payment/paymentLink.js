// ENH-06 (KAN-111): pay-by-link for phone and office bookings (part of M5).
//
// - An agent sends a PENDING booking's customer a link to /pay/<token>. The token (M1 auth_token, PAYMENT_LINK) is
//   hashed like every other token, bound to that one booking and ends when the booking's hold ends.
// - The customer opens it without logging in, sees the booking and pays on Stripe Checkout: the same FR-PAY-01 flow
//   and the same signed webhook (FR-PAY-03), so only the gateway confirms the booking.
// - The agent sees "sent" and "opened" on the booking (paid = CONFIRMED); each step is in the audit log.
// - The email goes through the outbox like account emails: never in an event (events are written to the audit log),
//   and its body is wiped once sent (linkExpiresAt).
const env = require('../../config/env');
const clock = require('../../lib/clock');
const agency = require('../../config/agency');
const { Events, emit, on } = require('../../lib/eventBus');
const { conflict, gone, notFound } = require('../../lib/errors');
const { escapeHtml: esc, formatUsd: usd } = require('../../lib/format');
const accounts = require('../m01-accounts/service');
const bookings = require('../m04-booking/service');

const notifications = () => require('../m08-notification/service');
const payments = () => require('./service');

const MSG = {
  invalid: 'This payment link is not valid. Check that you copied the whole link, or ask the agency to send a new one.',
  used: 'This payment link has already been used. The booking is paid.',
  expired: 'This booking has expired. Call the agency to make a new booking.',
  closed: (status) =>
    `This booking is ${status.toLowerCase()}, so it cannot be paid. Call the agency if this is a mistake.`,
  notPending: 'Only a booking waiting for payment can get a payment link.',
  holdEnded: 'The hold has already ended. Create a new booking for the customer.',
};

// ---------- The agent sends the link ----------

async function send(staff, reference) {
  const b = await bookings.paymentLinkTarget(reference, staff);
  if (b.status !== 'PENDING') throw conflict(MSG.notPending);
  if (!b.holdActive) throw conflict(MSG.holdEnded, { code: 'HOLD_ENDED' });
  // The email is sent by M8 on this event (team rule: emails come from events). M8 creates the token, so it is never
  // in an event or the audit log.
  emit(Events.PAYMENT_LINK_REQUESTED, {
    actor: staff,
    bookingId: b.id,
    reference: b.reference,
    holdUntil: b.holdUntil,
  });
  return { sentTo: b.customer.email, holdUntil: b.holdUntil };
}

// M8, on payment.link_requested: the token (M1), the email through the outbox (body wiped once sent), the "sent" note.
async function emailLink({ bookingId, reference, holdUntil, actor }) {
  const data = await bookings.documentData(bookingId);
  if (!data || data.status !== 'PENDING') return null;
  const until = new Date(holdUntil);
  const token = await accounts.issuePaymentLinkToken(bookingId, until);
  const link = `${env.CLIENT_URL}/pay/${token}`;
  if (env.NODE_ENV === 'development') console.log(`[dev] payment link for ${reference}: ${link}`);
  const when = until.toLocaleString('en-GB', {
    timeZone: env.TIME_ZONE,
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
  const intro = `Here is the secure link to pay ${usd(data.totalPrice)} by card for booking ${reference}. It works until ${when}; after that the places are released.`;
  const arabic = data.customer.language === 'ar'; // KAN-116
  const whenArabic = until.toLocaleString('ar-LB', { timeZone: env.TIME_ZONE, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const introArabic = `هذا الرابط الآمن لدفع ${usd(data.totalPrice, 'ar-LB')} بالبطاقة للحجز ${reference}. يعمل حتى ${whenArabic}، وبعدها تُتاح الأماكن للآخرين.`;
  const noAccount = 'لا تحتاج إلى حساب. تُكتب بيانات البطاقة على صفحة مزوّد الدفع الآمنة.';
  const row = await notifications().queue({
    to: data.customer.email,
    ...(arabic
      ? {
          subject: `ادفع لحجزك ${reference} في بيوند بوردرز`,
          html: `<div dir="rtl" lang="ar"><p>مرحباً ${esc(data.customer.fullName)}،</p><p>${esc(introArabic)}</p><p><a href="${link}">ادفع للحجز ${esc(reference)}</a></p><p>${noAccount}</p><p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p></div>`,
          text: `مرحباً ${data.customer.fullName}،\n\n${introArabic}\n\n${link}\n\n${noAccount}\n\n${agency.name}، ${agency.phone}، ${agency.email}`,
        }
      : {
    subject: `Pay for your Beyond Borders booking ${reference}`,
    html: `<p>Hello ${esc(data.customer.fullName)},</p><p>${esc(intro)}</p><p><a href="${link}">Pay for booking ${esc(reference)}</a></p><p>You don't need an account. Card details are typed on our payment provider's secure page.</p><p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p>`,
    text: `Hello ${data.customer.fullName},\n\n${intro}\n\n${link}\n\nYou don't need an account. Card details are typed on our payment provider's secure page.\n\n${agency.name}, ${agency.phone}, ${agency.email}`,
        }),
    linkExpiresAt: until,
  });
  if (!row) return null; // not queued (for example, too many link emails to this address this hour)
  // ENH-12 (KAN-117): the same link on WhatsApp for a customer who opted in; it stops when the link expires.
  await notifications().whatsappPaymentLink({ customer: data.customer, reference, amount: data.totalPrice, until: when, link, expiresAt: until });
  await bookings.notePaymentLink(bookingId, 'sent');
  emit(Events.PAYMENT_LINK_SENT, { actor, bookingId, reference });
  return row;
}

// ---------- The customer opens and pays it ----------

// The booking behind a link, or an error that says why it can't be paid.
async function bookingFor(token) {
  const t = await accounts.findPaymentLinkToken(token);
  if (!t) throw notFound(MSG.invalid);
  if (t.usedAt) throw gone(MSG.used);
  const view = await bookings.paymentLinkView(t.bookingId);
  if (!view) throw notFound(MSG.invalid);
  if (view.status === 'CONFIRMED' || view.status === 'COMPLETED') throw gone(MSG.used);
  if (view.status !== 'PENDING') throw gone(view.status === 'EXPIRED' ? MSG.expired : MSG.closed(view.status));
  if (!view.holdActive || t.expiresAt <= clock.now()) throw gone(MSG.expired, { code: 'HOLD_ENDED' });
  return view;
}

async function open(token) {
  const view = await bookingFor(token);
  if (view.firstOpen) {
    await bookings.notePaymentLink(view.id, 'opened');
    emit(Events.PAYMENT_LINK_OPENED, { bookingId: view.id, reference: view.reference });
  }
  const { id, firstOpen, customerEmail, ...shown } = view; // eslint-disable-line no-unused-vars
  return shown;
}

async function checkout(token) {
  const view = await bookingFor(token);
  const b = await bookings.getBookingForPaymentById(view.id);
  // Back to a public page: the customer may not have an account.
  const back = (cancelled) => `${env.CLIENT_URL}/pay/done?ref=${b.reference}${cancelled ? '&cancelled=1' : ''}`;
  return payments().checkoutFor(b, {
    customerEmail: view.customerEmail,
    successUrl: back(false),
    cancelUrl: back(true),
  });
}

// CARD_PAYMENTS=demo: the card form on the link's page. The booking's customer is the one paying.
async function payByCard(token, card) {
  const view = await bookingFor(token);
  const b = await bookings.getBookingForPaymentById(view.id);
  const r = await payments().chargeDemoCard(b, card, { kind: 'CUSTOMER', id: b.customerId, name: view.customerName });
  return { ...r, reference: b.reference };
}

// Once paid (by the link or any other way), the booking's links are used up.
function listen() {
  on(Events.BOOKING_CONFIRMED, ({ bookingId }) => accounts.usePaymentLinkTokens(bookingId));
}

module.exports = { send, emailLink, open, checkout, payByCard, listen, MSG };
