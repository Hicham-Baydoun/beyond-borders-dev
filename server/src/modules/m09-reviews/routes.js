// M9 Reviews routes. Mounted under /api/v1.
const express = require('express');
const { z } = require('zod');
const { bookingReferenceSchema, reviewCreateSchema, reviewListQuerySchema, reviewVisibilitySchema } = require('@bb/shared');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
const customer = requireRole(Roles.CUSTOMER);
const admin = requireRole(Roles.ADMINISTRATOR);

// FR-REV-01: a customer reviews their own Completed booking, once.
router.post('/reviews', customer, validate({ body: reviewCreateSchema }), controller.create);
router.get('/bookings/:ref/review', customer, validate({ params: z.object({ ref: bookingReferenceSchema }) }), controller.forBooking);

// FR-REV-02: administrators moderate (agents get 403). Hidden, never deleted.
router.get('/admin/reviews', admin, validate({ query: reviewListQuerySchema }), controller.moderation);
router.patch('/reviews/:id', admin, validate.id, validate({ body: reviewVisibilitySchema }), controller.setHidden);

// Public: visible reviews and the average for the trip page (FR-SRC-03).
router.get('/packages/:id/reviews', publicRoute, validate.id, controller.forPackage);

module.exports = router;
