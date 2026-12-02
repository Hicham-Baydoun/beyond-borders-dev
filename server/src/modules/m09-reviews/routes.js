// M9 Reviews routes. Mounted under /api/v1.
const express = require('express');
const { z } = require('zod');
const { bookingReferenceSchema, reviewCreateSchema, reviewListQuerySchema, reviewReplySchema, reviewVisibilitySchema } = require('@bb/shared');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
const customer = requireRole(Roles.CUSTOMER);
// Reviews show on the public trip pages, which every branch shares, so head office moderates them.
const admin = requireRole(Roles.SUPER_ADMIN);

// FR-REV-01: a customer reviews their own Completed booking, once.
router.post('/reviews', customer, validate({ body: reviewCreateSchema }), controller.create);
router.get('/bookings/:ref/review', customer, validate({ params: z.object({ ref: bookingReferenceSchema }) }), controller.forBooking);

// FR-REV-02: super admins moderate (branch administrators and agents get 403). Hidden, never deleted.
router.get('/admin/reviews', admin, validate({ query: reviewListQuerySchema }), controller.moderation);
router.patch('/reviews/:id', admin, validate.id, validate({ body: reviewVisibilitySchema }), controller.setHidden);
// ENH-10 (KAN-115): the agency's public reply (PUT: the first reply and every edit).
router.put('/reviews/:id/reply', admin, validate.id, validate({ body: reviewReplySchema }), controller.reply);

// Public: visible reviews and the average for the trip page (FR-SRC-03).
router.get('/packages/:id/reviews', publicRoute, validate.id, controller.forPackage);

module.exports = router;
