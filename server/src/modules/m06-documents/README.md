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
