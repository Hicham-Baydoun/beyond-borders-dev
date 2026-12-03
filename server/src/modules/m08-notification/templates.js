// M8 email templates. Each returns { subject, html, text }. b: bookings.documentData() (names only, no passports).
// Every value from the database is escaped in the HTML.
const env = require('../../config/env');
const agency = require('../../config/agency');

const { escapeHtml: esc, formatUsd: usd, formatLongDate: date } = require('../../lib/format');
const METHOD = {
  CARD: 'to the card used for payment',
  CASH: 'in cash at the agency',
  BANK_TRANSFER: 'by bank transfer',
};

const bookingUrl = (b) => `${env.CLIENT_URL}/bookings/${b.reference}`;
// "Istanbul in spring, Sat, Jun 12, 2027 to Wed, Jun 16, 2027"; in Arabic the range reads "من ... إلى ...".
const trip = (b, locale = 'en-US') => {
  const [from, to] = [date(b.departure.departureDate, locale), date(b.departure.returnDate, locale)];
  return locale.startsWith('ar') ? `${b.departure.package.title}، من ${from} إلى ${to}` : `${b.departure.package.title}, ${from} to ${to}`;
};

// lines: plain-text paragraphs; the same content builds the HTML and the text part.
function layout(b, subject, lines, { link = true } = {}) {
  const html = [
    `<p>Hello ${esc(b.customer.fullName)},</p>`,
    ...lines.map((l) => `<p>${esc(l)}</p>`),
    link ? `<p><a href="${bookingUrl(b)}">Open booking ${esc(b.reference)}</a></p>` : '',
    `<p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p>`,
  ].join('');
  const text = [
    `Hello ${b.customer.fullName},`,
    ...lines,
    link ? `Open your booking: ${bookingUrl(b)}` : '',
    `${agency.name}, ${agency.phone}, ${agency.email}`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return { subject, html, text };
}

// ENH-10: the review page of the trip, where the reply is shown.
const tripUrl = (b) => `${env.CLIENT_URL}/packages/${b.departure.package.id}`;

// ENH-09 (KAN-114): five star links to the review form on the booking page, the clicked star pre-selected.
// The booking page needs the customer to log in; it comes back to the same link after login.
const starLinks = (b) => [1, 2, 3, 4, 5].map((n) => ({ n, url: `${bookingUrl(b)}?rate=${n}#review`, label: `${'★'.repeat(n)}${'☆'.repeat(5 - n)}` }));
function reviewRequest(b, { reminder = false } = {}) {
  const where = b.departure.package.destination.name;
  const subject = reminder ? `A quick reminder: how was your trip to ${where}?` : `How was your trip to ${where}?`;
  const intro = reminder
    ? `A week ago we asked how your trip to ${where} went. If you have a minute, your review helps other travelers choose.`
    : `Welcome back! We hope you enjoyed ${b.departure.package.title}. How was it? Click a star to rate your trip.`;
  const stars = starLinks(b);
  const html = [
    `<p>Hello ${esc(b.customer.fullName)},</p>`,
    `<p>${esc(intro)}</p>`,
    `<p style="font-size:22px;letter-spacing:2px">${stars.map((s) => `<a href="${s.url}" style="text-decoration:none;color:#b8860b" title="${s.n} of 5">★</a>`).join(' ')}</p>`,
    `<p>${stars.map((s) => `<a href="${s.url}">${s.n} ${s.n === 1 ? 'star' : 'stars'}</a>`).join(' · ')}</p>`,
    `<p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p>`,
  ].join('');
  const text = [`Hello ${b.customer.fullName},`, intro, ...stars.map((s) => `${s.label}  ${s.url}`), `${agency.name}, ${agency.phone}, ${agency.email}`].join('\n\n');
  return { subject, html, text };
}

// ENH-01 (KAN-106): places came back on a departure the customer is waiting for.
function waitlistOffer({ customer, departure, travelers, offerExpiresAt }) {
  const link = `${env.CLIENT_URL}/book/${departure.id}?travelers=${travelers}`;
  const trip = `${departure.package.title}, ${date(departure.departureDate)} to ${date(departure.returnDate)}`;
  const until = new Date(offerExpiresAt).toLocaleString('en-GB', { timeZone: env.TIME_ZONE, day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  const subject = `Places are free for you: ${departure.package.title}`;
  const lines = [
    `Good news: ${travelers} ${travelers === 1 ? 'place came' : 'places came'} back on ${trip}, and we are holding ${travelers === 1 ? 'it' : 'them'} for you until ${until}.`,
    'Book before then to keep them; after that they go to the next person on the waiting list.',
  ];
  const html = [
    `<p>Hello ${esc(customer.fullName)},</p>`,
    ...lines.map((l) => `<p>${esc(l)}</p>`),
    `<p><a href="${link}">Book your places</a></p>`,
    `<p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p>`,
  ].join('');
  const text = [`Hello ${customer.fullName},`, ...lines, `Book your places: ${link}`, `${agency.name}, ${agency.phone}, ${agency.email}`].join('\n\n');
  return { subject, html, text };
}

// ENH-12 (KAN-117): the WhatsApp copies. WhatsApp only delivers templates approved by Meta, so each returns the
// template's name and its parameters ({{1}}, {{2}}...) in order, plus a readable copy for the admin outbox. The
// approved texts are in docs/operations/whatsapp.md. Parameters are names, references, dates, amounts and links:
// never a passport number, a traveler's date of birth or a file.
const whatsappMessage = (template, params) => ({ template, params, preview: `WhatsApp ${template}: ${params.join(' | ')}` });
const whatsapp = {
  // {{1}} name, {{2}} reference, {{3}} trip, {{4}} booking page
  bookingConfirmed: (b) => whatsappMessage('booking_confirmed', [b.customer.fullName, b.reference, trip(b), bookingUrl(b)]),
  // {{1}} name, {{2}} reference, {{3}} amount, {{4}} pay before, {{5}} payment link
  paymentLink: ({ customer, reference, amount, until, link }) =>
    whatsappMessage('payment_link', [customer.fullName, reference, usd(amount), until, link]),
  // {{1}} name, {{2}} trip title, {{3}} departure date, {{4}} booking page
  departureReminder: (b) =>
    whatsappMessage('departure_reminder', [b.customer.fullName, b.departure.package.title, date(b.departure.departureDate), bookingUrl(b)]),
  // {{1}} name, {{2}} document type, {{3}} reference, {{4}} booking page (the file itself is never sent)
  travelDocuments: (b, { typeLabel }) => whatsappMessage('travel_documents', [b.customer.fullName, typeLabel, b.reference, bookingUrl(b)]),
};

module.exports = {
  whatsapp,
  waitlistOffer,
  reviewRequest,

  // ENH-10 (KAN-115): the agency answered the customer's review.
  reviewReplied: (b, { reply }) => {
    const subject = `Beyond Borders replied to your review of ${b.departure.package.title}`;
    const lines = [`Thank you for reviewing ${b.departure.package.title}. We replied to your review:`, reply];
    const html = [
      `<p>Hello ${esc(b.customer.fullName)},</p>`,
      `<p>${esc(lines[0])}</p>`,
      `<blockquote style="border-left:3px solid #ccc;margin:0;padding-left:12px">${esc(reply).replace(/\n/g, '<br>')}</blockquote>`,
      `<p><a href="${tripUrl(b)}">See it on the trip page</a></p>`,
      `<p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p>`,
    ].join('');
    const text = [`Hello ${b.customer.fullName},`, ...lines, `See it on the trip page: ${tripUrl(b)}`, `${agency.name}, ${agency.phone}, ${agency.email}`].join('\n\n');
    return { subject, html, text };
  },

  // ENH-07 (KAN-112): a saved traveler's passport expires within 6 months. Only the last 3 characters of the number.
  passportExpiring: ({ customer, traveler }) => {
    const link = `${env.CLIENT_URL}/profile#saved-travelers`;
    const subject = `${traveler.fullName}'s passport expires on ${date(traveler.passportExpiry)}`;
    const lines = [
      `The passport saved for ${traveler.fullName} (number ending in ${traveler.passportLast3}) expires on ${date(traveler.passportExpiry)}.`,
      'Many countries only let you in with a passport valid for 6 months after you arrive. If you renew it, update the saved traveler so your next booking has the new details.',
    ];
    const html = [
      `<p>Hello ${esc(customer.fullName)},</p>`,
      ...lines.map((l) => `<p>${esc(l)}</p>`),
      `<p><a href="${link}">Update my saved travelers</a></p>`,
      `<p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p>`,
    ].join('');
    const text = [`Hello ${customer.fullName},`, ...lines, `Update your saved travelers: ${link}`, `${agency.name}, ${agency.phone}, ${agency.email}`].join('\n\n');
    return { subject, html, text };
  },

  // FR-NOT-01
  confirmed: (b, { attached }) => {
    if (b.customer.language === 'ar') {
      const text = `تم تأكيد حجزك ${b.reference}: ${trip(b, 'ar-LB')}. المسافرون: ${b.travelers.map((t) => t.fullName).join('، ')}. المبلغ الإجمالي: ${usd(b.totalPrice, 'ar-LB')}. ${attached ? 'الفاتورة وخطة الرحلة مرفقتان.' : 'الفاتورة وخطة الرحلة متاحتان في صفحة الحجز.'}`;
      return {
        subject: `تم تأكيد حجز بيوند بوردرز ${b.reference}`,
        html: `<div dir="rtl" lang="ar"><p>مرحباً ${esc(b.customer.fullName)}،</p><p>${esc(text)}</p><p><a href="${bookingUrl(b)}">افتح الحجز ${esc(b.reference)}</a></p><p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p></div>`,
        text: `مرحباً ${b.customer.fullName}،\n\n${text}\n\nافتح الحجز: ${bookingUrl(b)}\n\n${agency.name}، ${agency.phone}، ${agency.email}`,
      };
    }
    return layout(b, `Your Beyond Borders booking ${b.reference} is confirmed.`, [
      `Your booking ${b.reference} is confirmed: ${trip(b)}.`,
      `Travelers: ${b.travelers.map((t) => t.fullName).join(', ')}. Total paid: ${usd(b.totalPrice)}.`,
      attached ? 'Your invoice and itinerary are attached.' : 'Your invoice and itinerary are on your booking page.',
    ]);
  },

  // FR-NOT-02
  receipt: (b, p) =>
    layout(b, `Payment receipt for booking ${b.reference}`, [
      `We received ${usd(p.amount)} by ${p.method === 'CARD' ? 'card' : p.method === 'CASH' ? 'cash' : 'bank transfer'} on ${date(new Date(p.paidOn).toISOString())} for booking ${b.reference}.`,
      `${p.method === 'CARD' ? 'Transaction' : 'Receipt'} number: ${p.transactionId ?? p.receiptNo ?? '-'}.`,
    ]),

  cancelled: (b, { refundAmount, method, byAgency = false }) =>
    layout(b, `Your booking ${b.reference} has been cancelled.`, [
      byAgency
        ? `We are sorry: we had to cancel this departure of ${trip(b)}${b.cancelReason ? ` (${b.cancelReason})` : ''}, so your booking ${b.reference} is cancelled. You get back everything you paid.`
        : `Your booking ${b.reference} (${trip(b)}) has been cancelled.${b.cancelReason ? ` Reason: ${b.cancelReason}.` : ''}`,
      Number(refundAmount) > 0
        ? `You will get a refund of ${usd(refundAmount)}, paid ${METHOD[method] ?? 'the way you paid'}. We will email you again when it has been processed.`
        : byAgency
          ? 'Nothing had been paid yet, so there is nothing to refund.'
          : 'Under the cancellation policy no refund is due for this booking.',
    ]),

  refunded: (b, refund) =>
    layout(b, `Your refund of ${usd(refund.amount)} has been processed.`, [
      `Your refund of ${usd(refund.amount)} for booking ${b.reference} has been processed ${METHOD[refund.method] ?? ''}.`.replace(
        / \.$/,
        '.',
      ),
    ]),

  // FR-NOT-03: a link only; personal travel documents are never attached to an email.
  documentAttached: (b, { typeLabel }) =>
    layout(b, `New travel documents for booking ${b.reference}`, [
      `A new ${typeLabel.toLowerCase()} was added to your booking ${b.reference} (${trip(b)}).`,
      'Log in and open your booking to download it.',
    ]),

  // FR-NOT-04
  reminder: (b) =>
    layout(b, `Your trip to ${b.departure.package.destination.name} starts in 3 days`, [
      `${b.departure.package.title} leaves on ${date(b.departure.departureDate)}.`,
      'Your itinerary and travel documents are on your booking page. Have a wonderful trip!',
    ]),

  // ENH-08 (KAN-113): a trip the customer saved, with alerts on, got cheaper or has new dates. oldPrice/newPrice:
  // the lowest price per person before and now (both null when the price did not drop). newDates: 'YYYY-MM-DD'[].
  // stopUrl turns this trip's alerts off without logging in.
  savedTripAlert: ({ customer, trip, oldPrice = null, newPrice = null, newDates = [], stopUrl }) => {
    const link = `${env.CLIENT_URL}/packages/${trip.id}`;
    const shown = newDates.slice(0, 5).map((d) => date(d));
    const more = newDates.length - shown.length;
    const dates = `${shown.join('; ')}${more > 0 ? ` and ${more} more` : ''}`;
    const subject = newPrice
      ? `Price drop: ${trip.title} is now ${usd(newPrice)} per person`
      : `New ${newDates.length === 1 ? 'date' : 'dates'} for ${trip.title}`;
    const lines = [
      `Good news about ${trip.title}, a trip you saved.`,
      newPrice && `The price per person dropped from ${usd(oldPrice)} to ${usd(newPrice)}.`,
      newDates.length === 1 && `A new departure was added: ${dates}.`,
      newDates.length > 1 && `New departures were added: ${dates}.`,
      'Prices and places can change, so check the trip page before you book.',
    ].filter(Boolean);
    const why = 'You get this email because you turned on alerts for this saved trip. We send at most one a week.';
    const html = [
      `<p>Hello ${esc(customer.fullName)},</p>`,
      ...lines.map((l) => `<p>${esc(l)}</p>`),
      `<p><a href="${link}">See the trip</a></p>`,
      `<p>${esc(agency.name)}<br>${esc(agency.phone)} · ${esc(agency.email)}</p>`,
      `<p style="font-size:12px;color:#666">${esc(why)} <a href="${stopUrl}">Stop alerts for this trip</a></p>`,
    ].join('');
    const text = [`Hello ${customer.fullName},`, ...lines, `See the trip: ${link}`, `${agency.name}, ${agency.phone}, ${agency.email}`, `${why} Stop alerts for this trip: ${stopUrl}`].join('\n\n');
    return { subject, html, text };
  },
};

