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
- PDFs come from `src/adapters/pdf.js`, a small built-in writer. Latin text uses the standard Helvetica fonts; a line
  with Arabic (or other letters Helvetica lacks) uses IBM Plex Sans Arabic from `server/assets/fonts` (SIL Open Font
  License), embedded with only the letters used, joined by fontkit and put in reading order by bidi-js (DOC-03,
  KAN-102). Letters neither font has print as "?".
- The agency logo (`server/assets/agency-logo.png`, an 8-bit RGB PNG without transparency) heads the invoice and the
  itinerary, and head office can place it on an invoice form (the "Agency logo" element). To change the logo, replace
  that file and `INVOICE_LOGO_RATIO` in `shared/invoiceLayout.js` (its height for its width; a test checks they match).
- `POST /documents` (staff, multipart: reference, docType, file): PDF, JPG or PNG checked from the first bytes,
  10 MB at most, stored under a random name; emits `document.attached`.
- `GET /documents/:id/download`: the booking's customer (after payment) or staff; others 404, no session 401.
- Agency details on documents: `src/config/agency.js` (AGENCY_NAME, AGENCY_ADDRESS, AGENCY_PHONE, AGENCY_EMAIL).

## Invoice forms (head office designs them and assigns one to each branch)

- Pages (super admins only): `/admin/invoice-forms` lists the forms, the default form and the form of each branch;
  `/admin/invoice-forms/:id` (or `new`) is the designer. Branch staff never see them: their invoices simply print
  with their branch's form.
- Which form prints a booking's invoice (`invoiceForms.invoiceWithForm`): the form of the booking's branch; for an
  online booking, of the customer's branch; otherwise the default form; with no default form, the built-in invoice.
  No form at all: every invoice prints exactly as before.
- Fields are listed by entity, each entity with its fields under it: Booking, Customer, Branch, Agent who booked, Trip,
  Destination, Departure, Promo code, and lists printed as tables (Travelers, Extras, Payments, Price lines), plus Agency
  (src/config/agency.js) and Invoice (computed: number, date, total paid, balance...).
- Database entities list their columns from the database schema (Prisma's model), so a new column appears by itself.
  Private and internal columns never do: ids, passwords, passports, sessions, two-step secrets, gateway ids and the
  agency's costs (`HIDDEN` and each entity's `hide` in `invoiceFields.js`). The invoice query selects only the listed
  columns (`invoiceSelect()`, run by `bookings.invoiceRecord()`).
- A layout (`shared/invoiceLayout.js`): field, text, line and table elements placed in PDF points on an A4 page. Text
  wraps inside its width; a table has as many rows as the booking; what is below moves down, and long content continues
  on a new page (tables repeat their header). A field with no value prints nothing, not even its label.
- Tables `invoice_form` (name, layout, `isDefault`: one at most) and `branch_invoice_form` (branch to form; no row: the
  default). API under `/admin/invoice-forms`: list, `fields`, create, open, change, delete, `PUT default`,
  `PUT branches/:branchId`, and `POST` then `GET preview` (a sample or a real booking). Every change emits
  `invoice_form.changed` for the audit log.
- The confirmation email's invoice uses the form too; the itinerary is unchanged.
