// M6 Documents: business rules. Other modules call these functions, never the repository.
// FR-PAY-05 invoice and itinerary PDFs, FR-DOC-01 agents attach supplier documents, FR-DOC-02 downloads.
//
// - Invoices and itineraries are generated from the booking whenever they are needed, so they always show the
//   current payments. When a booking is confirmed, M8 asks for both (ensureBookingDocuments) to attach them to the
//   confirmation email; they are also written to storage/documents/<ref>/ for that email.
// - Supplier documents are files agents upload: PDF, JPG or PNG, checked from their first bytes, stored under a
//   random name. Downloads go through a protected route, never a public folder.
const { createPdf } = require('../../adapters/pdf');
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
const usd = (v) => `$${Number(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const longDate = (iso) => new Date(`${String(iso).slice(0, 10)}T00:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const shortDate = (d) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// ---------- FR-PAY-05: invoice and itinerary ----------

function agencyHeader(pdf, title) {
  pdf.text(agency.name, { size: 18, bold: true });
  pdf.text(`${agency.address}  ·  ${agency.phone}  ·  ${agency.email}`, { size: 9, color: [0.35, 0.35, 0.35] });
  pdf.space(14).text(title, { size: 14, bold: true }).rule();
}

function invoicePdf(b) {
  const pdf = createPdf({ title: `Invoice ${b.reference}` });
  agencyHeader(pdf, 'Invoice');
  const r = pdf.right;
  pdf.row([{ text: 'Invoice number', x: 50, bold: true }, { text: `INV-${b.reference}`, x: 170 }]);
  pdf.row([{ text: 'Booking reference', x: 50, bold: true }, { text: b.reference, x: 170 }]);
  pdf.row([{ text: 'Invoice date', x: 50, bold: true }, { text: shortDate(b.confirmedAt), x: 170 }]);
  pdf.row([{ text: 'Customer', x: 50, bold: true }, { text: `${b.customer.fullName}, ${b.customer.email}`, x: 170 }]);

  pdf.space(10).text('Trip', { bold: true }).rule();
  pdf.text(`${b.departure.package.title}, ${b.departure.package.destination.name} (${b.departure.package.destination.country})`);
  pdf.text(`${longDate(b.departure.departureDate)} to ${longDate(b.departure.returnDate)}`);
  pdf.text(`Travelers: ${b.travelers.map((t) => t.fullName).join(', ')}`);

  pdf.space(10).row([{ text: 'Description', x: 50 }, { text: 'Amount', x: r, align: 'right' }], { bold: true }).rule();
  pdf.row([
    { text: `${b.departure.package.title}: ${usd(b.pricePerPerson)} x ${b.travelers.length}` },
    { text: usd(b.totalPrice), x: r, align: 'right' },
  ].map((c) => ({ x: 50, ...c })));
  pdf.rule().row([{ text: 'Total', x: 50 }, { text: usd(b.totalPrice), x: r, align: 'right' }], { bold: true });

  pdf.space(14).text('Payments', { bold: true }).rule();
  let net = 0;
  for (const p of b.payments) {
    const refund = p.type === 'REFUND';
    if (refund && p.refundStatus !== 'COMPLETED') continue;
    net += (refund ? -1 : 1) * Number(p.amount);
    pdf.row([
      { text: `${refund ? 'Refund' : 'Payment'}, ${METHOD[p.method] ?? p.method}, ${shortDate(p.paidOn)}`, x: 50 },
      { text: p.transactionId ?? p.receiptNo ?? '', x: 300 },
      { text: `${refund ? '-' : ''}${usd(p.amount)}`, x: r, align: 'right' },
    ]);
  }
  if (!b.payments.length) pdf.text('No payment recorded.');
  pdf.rule();
  pdf.row([{ text: 'Total paid', x: 50 }, { text: usd(net), x: r, align: 'right' }], { bold: true });
  pdf.row([{ text: 'Balance', x: 50 }, { text: usd(Math.max(0, Number(b.totalPrice) - net)), x: r, align: 'right' }], { bold: true });
  if (b.cancelledAt) pdf.space(8).text(`This booking was cancelled on ${shortDate(b.cancelledAt)}.`, { size: 9 });

  pdf.space(20).text(`Thank you for travelling with ${agency.name}.`, { size: 9, color: [0.35, 0.35, 0.35] });
  return pdf.toBuffer();
}

function itineraryPdf(b) {
  const pdf = createPdf({ title: `Itinerary ${b.reference}` });
  const pkg = b.departure.package;
  agencyHeader(pdf, 'Itinerary');
  pdf.text(pkg.title, { size: 13, bold: true });
  pdf.text(`${pkg.destination.name}, ${pkg.destination.country}  ·  Booking ${b.reference}`);
  pdf.text(`Travelers: ${b.travelers.map((t) => t.fullName).join(', ')}`);

  pdf.space(10).text('Day by day', { bold: true }).rule();
  const start = Date.parse(`${b.departure.departureDate}T00:00:00Z`);
  const days = Math.round((Date.parse(`${b.departure.returnDate}T00:00:00Z`) - start) / 86_400_000) + 1;
  for (let i = 0; i < days; i += 1) {
    const date = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    const what = i === 0 ? `Departure to ${pkg.destination.name}, transfer to your hotel.` : i === days - 1 ? 'Check out and return flight home.' : `Your time in ${pkg.destination.name}, as described in the programme.`;
    pdf.row([{ text: `Day ${i + 1}`, x: 50, bold: true }, { text: longDate(date), x: 110 }]);
    pdf.text(what, { x: 110 });
  }

  pdf.space(10).text('Included', { bold: true }).rule().text(pkg.includedServices || 'See the trip page.');
  if (pkg.description) pdf.space(6).text(pkg.description, { size: 9 });
  pdf.space(10).text('Your travel documents (e-tickets, vouchers) are on your booking page once the agency adds them.', { size: 9 });
  pdf.space(10).text('Contact', { bold: true }).rule().text(`${agency.name}  ·  ${agency.phone}  ·  ${agency.email}`);
  return pdf.toBuffer();
}

const GENERATED = {
  invoice: { make: invoicePdf, file: (ref) => `Invoice_${ref}.pdf`, notYet: (msg) => notFound(msg.invoiceNotYet) },
  itinerary: { make: itineraryPdf, file: (ref) => `Itinerary_${ref}.pdf`, notYet: (msg) => conflict(msg.notYet) },
};

function build(kind, data) {
  try {
    return GENERATED[kind].make(data);
  } catch (err) {
    console.error(`Could not create the ${kind} of booking ${data.reference}:`, err.message); // Table 27
    throw conflict(MSG.generation);
  }
}

// GET /documents/invoice/:ref and /documents/itinerary/:ref: the owner or staff, confirmed bookings only.
async function generated(kind, reference, user) {
  const b = await bookings.findForDocuments(reference, user);
  if (!b.confirmedAt) throw GENERATED[kind].notYet(MSG);
  const data = await bookings.documentData(b.id);
  return { filename: GENERATED[kind].file(b.reference), buffer: build(kind, data) };
}

// For the confirmation email (M8): writes both PDFs and returns them as attachments ([{ filename, path }]).
// An empty list when the booking is not confirmed.
async function ensureBookingDocuments(bookingId) {
  const data = await bookings.documentData(bookingId);
  if (!data?.confirmedAt) return [];
  const files = [];
  for (const kind of ['invoice', 'itinerary']) {
    const filename = GENERATED[kind].file(data.reference);
    files.push({ filename, path: await storage.write(`documents/${data.reference}/${filename}`, build(kind, data)) });
  }
  return files;
}

// ---------- FR-DOC-01: supplier documents attached by agents ----------

// PDF, JPG or PNG, from the first bytes (a renamed .exe is refused, TC-DOC-01-03).
function fileKind(buffer) {
  if (buffer.length > 4 && buffer.subarray(0, 5).toString('latin1') === '%PDF-') return { ext: '.pdf', mime: 'application/pdf' };
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return { ext: '.jpg', mime: 'image/jpeg' };
  const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (buffer.length > 8 && png.every((v, i) => buffer[i] === v)) return { ext: '.png', mime: 'image/png' };
  return null;
}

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
  await bookings.assertStaffMayChange(reference, staff); // BRN-01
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

module.exports = { generated, ensureBookingDocuments, attach, download, listForBooking, invoicePdf, itineraryPdf, fileKind, MSG };
