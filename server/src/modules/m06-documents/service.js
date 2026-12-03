// M6 Documents: business rules. Other modules call these functions, never the repository.
// FR-PAY-05 invoice and itinerary PDFs, FR-DOC-01 agents attach supplier documents, FR-DOC-02 downloads.
//
// - Invoices and itineraries are generated from the booking whenever they are needed, so they always show the
//   current payments. When a booking is confirmed, M8 asks for both (ensureBookingDocuments) to attach them to the
//   confirmation email; they are also written to storage/documents/<ref>/ for that email.
// - Supplier documents are files agents upload: PDF, JPG or PNG, checked from their first bytes, stored under a
//   random name. Downloads go through a protected route, never a public folder.
const { createPdf } = require('../../adapters/pdf');
const { addDays } = require('../../lib/agencyTime');
const { daysBetween } = require('../m04-booking/refund');
const storage = require('../../adapters/storage');
const agency = require('../../config/agency');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const { DOCUMENT_TYPES } = require('@bb/shared');
const bookings = require('../m04-booking/service');
const repo = require('./repository');

const MSG = {
  invoiceNotYet: 'The invoice is created when the booking is confirmed.',
  notYet: 'Your documents will be available here after payment.',
  notFound: 'We could not find this document. Refresh the booking page and try again.',
  fileType: 'Only PDF, JPG and PNG files can be attached.',
  noFile: 'Choose the file to attach.',
  closed: 'Documents can only be attached to a held, confirmed or completed booking.',
  generation: 'Could not create the document, please try again in a moment.',
};

const TYPE_LABEL = Object.fromEntries(DOCUMENT_TYPES.map((t) => [t.value, t.label]));
const METHOD = { CARD: 'Card', CASH: 'Cash', BANK_TRANSFER: 'Bank transfer' };
// ENH-02: when a booking has a child or infant price, each traveler shows theirs: "Lea Khoury (Child, $487.50)".
// All-adult bookings look exactly as before.
const SHORT_CATEGORY = { ADULT: 'Adult', CHILD: 'Child', INFANT: 'Infant' };
const hasAgePrices = (b) => b.travelers.some((t) => t.priceCategory && t.priceCategory !== 'ADULT');
const travelerList = (b, w) =>
  b.travelers.map((t) => (hasAgePrices(b) ? `${t.fullName} (${w.say(SHORT_CATEGORY[t.priceCategory])}${w.comma}${w.usd(t.price)})` : t.fullName)).join(w.comma);
const { wordsFor } = require('./words'); // KAN-116: both documents are written in the customer's language
const { sniffFileType } = require('../../lib/fileType');

// ---------- FR-PAY-05: invoice and itinerary ----------

// DOC-03 (KAN-102): the agency logo heads both documents, with the agency name and contacts under it.
function agencyHeader(pdf, title) {
  pdf.logo({ width: 110 }).space(6);
  pdf.text(agency.name, { size: 11, bold: true });
  pdf.text(`${agency.address}  ·  ${agency.phone}  ·  ${agency.email}`, { size: 9, color: [0.35, 0.35, 0.35] });
  pdf.space(14).text(title, { size: 14, bold: true }).rule();
}

function invoicePdf(b) {
  const w = wordsFor(b.customer?.language);
  const { say, usd, longDate, shortDate } = w;
  const pdf = createPdf({ title: `Invoice ${b.reference}`, direction: w.direction });
  agencyHeader(pdf, say('Invoice'));
  const r = pdf.right;
  pdf.row([{ text: say('Invoice number'), x: 50, bold: true }, { text: `INV-${b.reference}`, x: 170 }]);
  pdf.row([{ text: say('Booking reference'), x: 50, bold: true }, { text: b.reference, x: 170 }]);
  pdf.row([{ text: say('Invoice date'), x: 50, bold: true }, { text: shortDate(b.confirmedAt), x: 170 }]);
  pdf.row([{ text: say('Customer'), x: 50, bold: true }, { text: `${b.customer.fullName}${w.comma}${b.customer.email}`, x: 170 }]);

  pdf.space(10).text(say('Trip'), { bold: true }).rule();
  pdf.text(`${b.departure.package.title}${w.comma}${b.departure.package.destination.name} (${b.departure.package.destination.country})`);
  pdf.text(`${longDate(b.departure.departureDate)} ${say('to')} ${longDate(b.departure.returnDate)}`);
  pdf.text(`${say('Travelers')}: ${travelerList(b, w)}`);

  pdf.space(10).row([{ text: say('Description'), x: 50 }, { text: say('Amount'), x: r, align: 'right' }], { bold: true }).rule();
  // ENH-02/03: one line per price category and the single rooms when there are any; otherwise the one line as before.
  const detailed = b.priceLines?.some((l) => l.category !== 'ADULT');
  const lines = detailed ? b.priceLines : [{ label: null, unitPrice: b.pricePerPerson, count: b.travelers.length, amount: b.totalPrice }];
  for (const line of lines) {
    pdf.row([
      // Ends before the amount column (CodeRabbit, PR #64): a long title is shortened, never overlapping the amount.
      { text: `${b.departure.package.title}${line.label ? `${w.comma}${say(line.label)}` : ''}: ${usd(line.unitPrice)} ${w.times} ${line.count}`, x: 50, width: r - 50 - 90 },
      { text: usd(line.amount), x: r, align: 'right' },
    ]);
  }
  pdf.rule().row([{ text: say('Total'), x: 50 }, { text: usd(b.totalPrice), x: r, align: 'right' }], { bold: true });

  pdf.space(14).text(say('Payments'), { bold: true }).rule();
  let net = 0;
  for (const p of b.payments) {
    const refund = p.type === 'REFUND';
    if (refund && p.refundStatus !== 'COMPLETED') continue;
    net += (refund ? -1 : 1) * Number(p.amount);
    pdf.row([
      { text: `${say(refund ? 'Refund' : 'Payment')}${w.comma}${say(METHOD[p.method] ?? p.method)}${w.comma}${shortDate(p.paidOn)}`, x: 50 },
      { text: p.transactionId ?? p.receiptNo ?? '', x: 300 },
      { text: `${refund ? '-' : ''}${usd(p.amount)}`, x: r, align: 'right' },
    ]);
  }
  if (!b.payments.length) pdf.text(say('No payment recorded.'));
  pdf.rule();
  pdf.row([{ text: say('Total paid'), x: 50 }, { text: usd(net), x: r, align: 'right' }], { bold: true });
  pdf.row([{ text: say('Balance'), x: 50 }, { text: usd(Math.max(0, Number(b.totalPrice) - net)), x: r, align: 'right' }], { bold: true });
  if (b.cancelledAt) pdf.space(8).text(`${say('This booking was cancelled on')} ${shortDate(b.cancelledAt)}.`, { size: 9 });

  pdf.space(20).text(`${say('Thank you for travelling with')} ${agency.name}.`, { size: 9, color: [0.35, 0.35, 0.35] });
  return pdf.toBuffer();
}

function itineraryPdf(b) {
  const w = wordsFor(b.customer?.language);
  const { say, longDate } = w;
  const pdf = createPdf({ title: `Itinerary ${b.reference}`, direction: w.direction });
  const pkg = b.departure.package;
  agencyHeader(pdf, say('Itinerary'));
  pdf.text(pkg.title, { size: 13, bold: true });
  pdf.text(`${pkg.destination.name}${w.comma}${pkg.destination.country}  ·  ${say('Booking')} ${b.reference}`);
  pdf.text(`${say('Travelers')}: ${travelerList(b, w)}`);
  if (b.extras?.length) pdf.text(`${say('Extras')}: ${b.extras.map((e) => e.name).join(w.comma)}`); // ENH-04

  pdf.space(10).text(say('Day by day'), { bold: true }).rule();
  const days = daysBetween(b.departure.departureDate, b.departure.returnDate) + 1;
  for (let i = 0; i < days; i += 1) {
    const date = addDays(b.departure.departureDate, i);
    const what = i === 0 ? say('Departure to {place}, transfer to your hotel.', { place: pkg.destination.name }) : i === days - 1 ? say('Check out and return flight home.') : say('Your time in {place}, as described in the programme.', { place: pkg.destination.name });
    pdf.row([{ text: `${say('Day')} ${i + 1}`, x: 50, bold: true }, { text: longDate(date), x: 110 }]);
    pdf.text(what, { x: 110 });
  }

  pdf.space(10).text(say('Included'), { bold: true }).rule().text(pkg.includedServices || say('See the trip page.'));
  if (pkg.description) pdf.space(6).text(pkg.description, { size: 9 });
  pdf.space(10).text(say('Your travel documents (e-tickets, vouchers) are on your booking page once the agency adds them.'), { size: 9 });
  pdf.space(10).text(say('Contact'), { bold: true }).rule().text(`${agency.name}  ·  ${agency.phone}  ·  ${agency.email}`);
  return pdf.toBuffer();
}

const GENERATED = {
  invoice: { make: invoicePdf, file: (ref) => `Invoice_${ref}.pdf`, notYet: () => notFound(MSG.invoiceNotYet) },
  itinerary: { make: itineraryPdf, file: (ref) => `Itinerary_${ref}.pdf`, notYet: () => conflict(MSG.notYet) },
};

function build(kind, data) {
  try {
    return GENERATED[kind].make(data);
  } catch (err) {
    console.error(`Could not create the ${kind} of booking ${data.reference}:`, err.message); // Table 27
    throw conflict(MSG.generation);
  }
}

// The invoice prints with the form head office gave the booking's branch (/admin/invoice-forms), or the default form;
// otherwise the built-in invoice. data: bookings.documentData(), when the caller already has it.
async function make(kind, bookingId, data = null) {
  const withForm = kind === 'invoice' ? await invoiceForms().invoiceWithForm(bookingId) : null;
  return withForm ?? build(kind, data ?? (await bookings.documentData(bookingId)));
}
const invoiceForms = () => require('./invoiceForms');

// GET /documents/invoice/:ref and /documents/itinerary/:ref: the owner or staff, confirmed bookings only.
async function generated(kind, reference, user) {
  const b = await bookings.findForDocuments(reference, user);
  if (!b.confirmedAt) throw GENERATED[kind].notYet();
  return { filename: GENERATED[kind].file(b.reference), buffer: await make(kind, b.id) };
}

// For the confirmation email (M8): writes both PDFs and returns them as attachments ([{ filename, path }]).
// An empty list when the booking is not confirmed.
// data: the caller's bookings.documentData(), when it already has it.
async function ensureBookingDocuments(bookingId, data = null) {
  data ??= await bookings.documentData(bookingId);
  if (!data?.confirmedAt) return [];
  const files = [];
  for (const kind of ['invoice', 'itinerary']) {
    const filename = GENERATED[kind].file(data.reference);
    files.push({ filename, path: await storage.write(`documents/${data.reference}/${filename}`, await make(kind, bookingId, data)) });
  }
  return files;
}

// ---------- FR-DOC-01: supplier documents attached by agents ----------

// PDF, JPG or PNG, from the first bytes (a renamed .exe is refused, TC-DOC-01-03).
const fileKind = (buffer) => sniffFileType(buffer, ['pdf', 'jpg', 'png']);

const documentDto = (d) => ({
  id: d.id,
  docType: d.docType,
  typeLabel: TYPE_LABEL[d.docType] ?? d.docType,
  originalName: d.originalName,
  mimeType: d.mimeType,
  uploadedBy: d.uploadedBy?.fullName ?? null,
  uploadedOn: d.uploadedOn,
  url: `/api/v1/documents/${d.id}/download`,
});

const listForBooking = async (bookingId) => (await repo.listForBooking(bookingId)).map(documentDto);

// staff: the agent ({ id, name, role, ... }). file: from multer (memory storage, 10 MB at most).
async function attach(staff, { reference, docType }, file) {
  if (!file?.buffer) throw badRequest(MSG.noFile, { file: [MSG.noFile] });
  const kind = fileKind(file.buffer);
  if (!kind) throw badRequest(MSG.fileType, { file: [MSG.fileType] });
  const b = await bookings.findForDocuments(reference, staff);
  bookings.assertMayChange(b, staff); // BRN-01
  if (!['PENDING', 'CONFIRMED', 'COMPLETED'].includes(b.status)) throw conflict(MSG.closed);
  const filePath = await storage.save(`documents/${b.reference}`, file.buffer, kind.ext); // random file name
  const originalName = String(file.originalname ?? `document${kind.ext}`).replace(/[\\/\r\n"]/g, '_').slice(0, 200);
  const doc = await repo.create({ bookingId: b.id, docType, originalName, filePath, mimeType: kind.mime, uploadedById: staff.id });
  emit(Events.DOCUMENT_ATTACHED, { actor: staff, bookingId: b.id, reference: b.reference, documentId: doc.id, docType });
  return documentDto(doc);
}

// ---------- FR-DOC-02: downloads ----------

// The owner or staff; anyone else gets 404 (they learn nothing about the file). Customers wait for payment.
async function download(id, user) {
  const doc = await repo.findById(id);
  if (!doc) throw notFound(MSG.notFound);
  const b = await bookings.findForDocumentsById(doc.bookingId, user).catch(() => {
    throw notFound(MSG.notFound);
  });
  if (user.kind === 'CUSTOMER' && !b.confirmedAt) throw conflict(MSG.notYet);
  return { filename: doc.originalName, mimeType: doc.mimeType, buffer: await storage.read(doc.filePath) };
}

module.exports = { TYPE_LABEL, generated, ensureBookingDocuments, attach, download, listForBooking, invoicePdf, itineraryPdf, fileKind, MSG };
