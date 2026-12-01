// Text the server writes for people: API messages, emails, PDFs. One place, so an amount or a date reads the same
// in the invoice, the email and the error message (the client's twin is client/src/lib/format.js).

// "$1,300.00". v: Decimal, string or number.
// A discount line (ENH-05) is negative: "-$65.00", not "$-65.00".
const formatUsd = (v) => `${Number(v) < 0 ? '-' : ''}$${Math.abs(Number(v)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

// Calendar dates ('YYYY-MM-DD' or a DATE column at UTC midnight): "Sat, Jun 12, 2027".
const formatLongDate = (iso) =>
  new Date(`${String(iso instanceof Date ? iso.toISOString() : iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

// An instant's UTC calendar day: "Mar 1, 2027".
const formatShortDate = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// For every value from the database that goes into HTML (emails).
const escapeHtml = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

module.exports = { formatUsd, formatLongDate, formatShortDate, escapeHtml };
