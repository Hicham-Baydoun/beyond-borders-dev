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

// Invoice forms (super admins only): head office designs forms and assigns one to each branch; the branches' invoices
// print with them. Preview: POST keeps the layout for this session, GET prints it as a PDF (shown in the designer).
const headOffice = requireRole(Roles.SUPER_ADMIN);
const formId = z.number({ invalid_type_error: 'Choose a form.' }).int().positive().nullable();
const formBody = z.object({
  name: z.string({ required_error: 'Name the form.' }).trim().min(1, 'Name the form, for example "Hamra invoice".').max(80, 'Keep the name under 80 characters.'),
  layout: invoiceLayoutSchema,
});
router.get('/admin/invoice-forms', headOffice, controller.invoiceForms);
router.get('/admin/invoice-forms/fields', headOffice, controller.invoiceFields);
router.post(
  '/admin/invoice-forms/preview',
  headOffice,
  validate({ body: z.object({ layout: invoiceLayoutSchema, reference: z.union([z.literal(''), bookingReferenceSchema]).optional() }) }),
  controller.keepInvoicePreview,
);
router.get('/admin/invoice-forms/preview', headOffice, controller.invoicePreview);
router.put('/admin/invoice-forms/default', headOffice, validate({ body: z.object({ formId }) }), controller.setDefaultInvoiceForm);
router.put(
  '/admin/invoice-forms/branches/:branchId',
  headOffice,
  validate({ params: z.object({ branchId: z.coerce.number().int().positive() }), body: z.object({ formId }) }),
  controller.assignInvoiceForm,
);
router.post('/admin/invoice-forms', headOffice, validate({ body: formBody }), controller.createInvoiceForm);
router.get('/admin/invoice-forms/:id', headOffice, validate.id, controller.invoiceForm);
router.patch(
  '/admin/invoice-forms/:id',
  headOffice,
  validate.id,
  validate({ body: formBody.partial().refine((v) => v.name !== undefined || v.layout !== undefined, 'Change the name or the layout, then save.') }),
  controller.updateInvoiceForm,
);
router.delete('/admin/invoice-forms/:id', headOffice, validate.id, controller.deleteInvoiceForm);

module.exports = router;
