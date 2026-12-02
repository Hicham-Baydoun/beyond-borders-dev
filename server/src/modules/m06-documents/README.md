# M6 Documents

**Purpose:** Invoice and itinerary PDFs, upload and download of travel documents.

**Requirements:** FR-PAY-05, FR-DOC-01, FR-DOC-02

**API resources:** /documents

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built (KAN-50, KAN-51, KAN-52)

- Invoice and itinerary PDFs are generated from the booking when asked for (`GET /documents/invoice/:ref`,
  `/documents/itinerary/:ref`), so they always show the current payments. Customers get them once the booking was
  confirmed (invoice 404 before, itinerary 409). `ensureBookingDocuments()` writes both to
  `storage/documents/<ref>/` for the confirmation email (M8).
- PDFs come from `src/adapters/pdf.js`, a small built-in writer (standard fonts, Latin-1 text). Swap that file for
  PDFKit if documents need images or non-Latin names.
- `POST /documents` (staff, multipart: reference, docType, file): PDF, JPG or PNG checked from the first bytes,
  10 MB at most, stored under a random name; emits `document.attached`.
- `GET /documents/:id/download`: the booking's customer (after payment) or staff; others 404, no session 401.
- Agency details on documents: `src/config/agency.js` (AGENCY_NAME, AGENCY_ADDRESS, AGENCY_PHONE, AGENCY_EMAIL).

## Invoice layout (head office designs the invoice)

- Page `/admin/invoice-layout` (super admins; the invoice is the same for every branch). Fields are listed by entity,
  each entity with its fields under it: Booking, Customer, Branch, Agent who booked, Trip, Destination, Departure,
  Promo code, and lists printed as tables (Travelers, Extras, Payments, Price lines), plus Agency (src/config/agency.js)
  and Invoice (computed: number, date, total paid, balance...).
- Database entities list their columns from the database schema (Prisma's model), so a new column appears by itself.
  Private and internal columns never do: ids, passwords, passports, sessions, two-step secrets, gateway ids and the
  agency's costs (`HIDDEN` and each entity's `hide` in `invoiceFields.js`). The invoice query selects only the listed
  columns (`invoiceSelect()`, run by `bookings.invoiceRecord()`).
- The layout (`shared/invoiceLayout.js`): field, text, line and table elements placed in PDF points on an A4 page.
  Text wraps inside its width; a table has as many rows as the booking; what is below moves down, and long content
  continues on a new page (tables repeat their header). A field with no value prints nothing, not even its label.
- Table `invoice_layout`: every save is a new version, the newest prints (`layout` null: the built-in invoice).
  `GET/PUT /admin/invoice-layout`; `POST` then `GET /admin/invoice-layout/preview` prints the layout being designed
  with a sample booking or a real one. Saving emits `invoice_layout.changed` for the audit log.
- Customers' invoices and the confirmation email's attachment use the saved layout at once; the itinerary is unchanged.
