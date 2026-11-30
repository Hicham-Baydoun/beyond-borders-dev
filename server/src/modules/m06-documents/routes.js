// M6 Documents routes. Mounted under /api/v1.
// Every file goes through these protected routes; nothing is served from a public folder (FR-DOC-02).
const express = require('express');
const { z } = require('zod');
const { DOCUMENT_MAX_MB, bookingReferenceSchema, documentUploadSchema } = require('@bb/shared');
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

module.exports = router;
