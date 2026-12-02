// M2 Catalog routes. Mounted under /api/v1.
// Visitors read active destinations and photos. The catalog is shared by every branch, so everything else
// (destinations, packages, departures, prices, promotions, extras, promo codes) is head office's: super admins only.
// Branch administrators get 403, like agents.
// The public package page and search live in M3.
const express = require('express');
const { z } = require('zod');
const {
  isoDateSchema,
  destinationSchema,
  destinationUpdateSchema,
  packageSchema,
  packageUpdateSchema,
  departureSchema,
  departureUpdateSchema,
  promotionSchema,
  extraSchema,
  extraUpdateSchema,
  promoCodeSchema,
  bookingCancelSchema,
} = require('@bb/shared');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const memoryUpload = require('../../middleware/memoryUpload');
const controller = require('./controller');

const router = express.Router();
const admin = requireRole(Roles.SUPER_ADMIN);
const body = (schema) => validate({ body: schema });

// Photos: up to 10 files of at most 5 MB, kept in memory until their type is checked (FR-CAT-01).
const MAX_MB = 5;
const photosUpload = memoryUpload({
  field: 'photos',
  maxMb: MAX_MB,
  maxFiles: 10,
  tooBig: `Each photo can be at most ${MAX_MB} MB. Make it smaller and try again.`,
  tooMany: 'Upload at most 10 photos at a time.',
});
const photoParams = validate({ params: z.object({ id: z.coerce.number().int().positive(), photoId: z.coerce.number().int().positive() }) });

// Destinations and photos (FR-CAT-01)
router.get('/destinations', publicRoute, controller.publicDestinations);
router.get('/photos/:id', publicRoute, validate.id, controller.photo);
router.get('/admin/destinations', admin, controller.adminDestinations);
router.post('/destinations', admin, body(destinationSchema), controller.createDestination);
router.patch('/destinations/:id', admin, validate.id, body(destinationUpdateSchema), controller.updateDestination);
router.post('/destinations/:id/archive', admin, validate.id, controller.archiveDestination);
router.post('/destinations/:id/restore', admin, validate.id, controller.restoreDestination);
router.post('/destinations/:id/photos', admin, validate.id, photosUpload, controller.addPhotos);
router.delete('/destinations/:id/photos/:photoId', admin, photoParams, controller.deletePhoto);

// Packages (FR-CAT-02)
const packageQuery = validate({ query: z.object({ status: z.enum(['ACTIVE', 'ARCHIVED']).optional() }) });
router.get('/admin/packages', admin, packageQuery, controller.adminPackages);
router.get('/admin/packages/:id', admin, validate.id, controller.adminPackage);
router.post('/packages', admin, body(packageSchema), controller.createPackage);
router.patch('/packages/:id', admin, validate.id, body(packageUpdateSchema), controller.updatePackage);
router.post('/packages/:id/archive', admin, validate.id, controller.archivePackage);
router.post('/packages/:id/restore', admin, validate.id, controller.restorePackage);

const seriesBody = body(z.object({
  first: isoDateSchema('Enter the first departure date.'), repeat: z.enum(['weekly', 'days', 'monthly']),
  interval: z.number().int().min(1).max(365).default(1), totalPlaces: z.number().int().min(1).max(500),
  count: z.number().int().min(1).max(500).optional(), end: isoDateSchema('Enter an end date.').optional(),
}).refine(v => Boolean(v.count) !== Boolean(v.end) && (!v.end || v.end >= v.first), 'Choose a count or an end date on or after the first date.'));
router.post('/packages/:id/series/preview', admin, validate.id, seriesBody, controller.previewSeries);
router.post('/packages/:id/series', admin, validate.id, seriesBody, controller.saveSeries);
router.post('/packages/:id/duplicate', admin, validate.id, controller.duplicate);

// Departures (FR-CAT-03)
router.post('/packages/:id/departures', admin, validate.id, body(departureSchema), controller.createDeparture);
router.patch('/departures/:id', admin, validate.id, body(departureUpdateSchema), controller.updateDeparture);
// FR-CAT-05: see who is affected, then cancel with full refunds.
router.get('/departures/:id/cancel-preview', admin, validate.id, controller.departureCancelPreview);
router.post('/departures/:id/cancel', admin, validate.id, body(bookingCancelSchema), controller.cancelDeparture);

// Seasonal prices and promotions (FR-CAT-04). PATCH replaces the whole rule, so it uses the same schema.
router.post('/packages/:id/promotions', admin, validate.id, body(promotionSchema), controller.createPromotion);
router.patch('/promotions/:id', admin, validate.id, body(promotionSchema), controller.updatePromotion);
router.delete('/promotions/:id', admin, validate.id, controller.deletePromotion);

// ENH-04 (KAN-109): optional extras. "Remove" is PATCH { active: false }; bookings keep their frozen copy.
router.post('/packages/:id/extras', admin, validate.id, body(extraSchema), controller.createExtra);
router.patch('/extras/:id', admin, validate.id, body(extraUpdateSchema), controller.updateExtra);

// ENH-05 (KAN-110): promo codes. Created and deactivated, never edited (bookings refer to them).
router.get('/promo-codes', admin, controller.listPromoCodes);
router.post('/promo-codes', admin, body(promoCodeSchema), controller.createPromoCode);
router.patch('/promo-codes/:id', admin, validate.id, body(z.object({ active: z.boolean({ required_error: 'Say whether the code is active.' }) })), controller.setPromoCodeActive);

module.exports = router;
