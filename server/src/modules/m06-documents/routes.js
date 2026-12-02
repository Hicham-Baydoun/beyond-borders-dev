// M6 Documents routes. Mounted under /api/v1.
// Every file goes through these protected routes; nothing is served from a public folder (FR-DOC-02).
const express = require('express');
const { z } = require('zod');
const { DOCUMENT_MAX_MB, bookingReferenceSchema, documentUploadSchema, invoiceLayoutSchema } = require('@bb/shared');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const memoryUpload = require('../../middleware/memoryUpload');
const controller = require('./controller');

const router = express.Router();
const anyone = requireRole(Roles.CUSTOMER, Roles.AGENT, Roles.ADMINISTRATOR);
const staff = requireRole(Roles.AGENT, Roles.ADMINISTRATOR);
const refParam = validate({ params: z.object({ ref: bookingReferenceSchema }) });

// One file, kept in memory until its type is checked from its first bytes (FR-DOC-01).
const fileUpload = memoryUpload({ field: 'file', maxMb: DOCUMENT_MAX_MB, tooBig: `A document can be at most ${DOCUMENT_MAX_MB} MB.`, tooMany: 'Attach one file at a time.' });

// FR-PAY-05 / FR-DOC-02: generated from the booking, for its customer or staff.
router.get('/documents/invoice/:ref', anyone, refParam, controller.invoice);
router.get('/documents/itinerary/:ref', anyone, refParam, controller.itinerary);

// FR-DOC-01: agents attach supplier documents (customers get 403).
router.post('/documents', staff, fileUpload, validate({ body: documentUploadSchema }), controller.attach);

// FR-DOC-02: the booking's customer or staff; anyone else 404, no session 401.
router.get('/documents/:id/download', anyone, validate.id, controller.download);

// The invoice layout (super admins: the invoice is the same for every branch). GET: the layout in use, its versions
// and the fields to choose from; PUT: a new version (layout null: back to the built-in invoice); preview: POST keeps
// the layout for this session, GET prints it as a PDF (shown inside the designer page).
const headOffice = requireRole(Roles.SUPER_ADMIN);
router.get('/admin/invoice-layout', headOffice, controller.invoiceLayout);
router.put('/admin/invoice-layout', headOffice, validate({ body: z.object({ layout: invoiceLayoutSchema.nullable() }) }), controller.saveInvoiceLayout);
router.post(
  '/admin/invoice-layout/preview',
  headOffice,
  validate({ body: z.object({ layout: invoiceLayoutSchema, reference: z.union([z.literal(''), bookingReferenceSchema]).optional() }) }),
  controller.keepInvoicePreview,
);
router.get('/admin/invoice-layout/preview', headOffice, controller.invoicePreview);

module.exports = router;
