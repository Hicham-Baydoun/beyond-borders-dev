// M4 Booking routes. Mounted under /api/v1.
// Bookings are looked up by their 6-character reference, never by the internal id (FR-BKG-04).
// Customers and staff share the routes; the role decides what they may send and see (FR-BKG-07).
const express = require('express');
const { z } = require('zod');
const { waitlistJoinSchema, agentBookingCreateSchema, bookingCancelSchema, bookingCreateSchema, bookingQuoteSchema, bookingReferenceSchema, travelerChangeSchema } = require('@bb/shared');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
const anyone = requireRole(Roles.CUSTOMER, Roles.AGENT, Roles.ADMINISTRATOR);
const refParam = validate({ params: z.object({ ref: bookingReferenceSchema }) });

// Customers send bookingCreateSchema; staff must also name the customer (agentBookingCreateSchema).
const bookingBody = (req, res, next) =>
  validate({ body: req.user.role === 'CUSTOMER' ? bookingCreateSchema : agentBookingCreateSchema })(req, res, next);

const staffListQuery = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(['PENDING', 'CONFIRMED', 'CANCELLED', 'REFUNDED', 'EXPIRED', 'COMPLETED']).optional(),
  customerId: z.coerce.number().int().positive().optional(),
  // BRN-01: a super admin's filter; ignored for branch staff, who always see their own branch and online bookings.
  branchId: z.union([z.literal('online'), z.coerce.number().int().positive()]).optional(),
});

// Customers: their own bookings (FR-BKG-05). Staff: every booking, with search and filters.
router.get('/bookings', anyone, validate({ query: staffListQuery }), controller.list);

// ENH-05 (KAN-110): the price the booking form shows, with "Have a code?" applied. Nothing is reserved.
router.post('/bookings/quote', anyone, validate({ body: bookingQuoteSchema }), controller.quote);

// FR-BKG-01 online (customer) and FR-BKG-07 agent bookings.
router.post('/bookings', anyone, bookingBody, controller.create);

// The owner, or any staff member.
router.get('/bookings/:ref', anyone, refParam, controller.get);

// FR-BKG-05: corrected traveler details until 7 days before departure.
router.patch('/bookings/:ref/travelers', anyone, refParam, validate({ body: travelerChangeSchema }), controller.changeTravelers);

// ENH-03 (KAN-108): the rooming list of a departure for the hotel, as JSON or CSV (?format=csv). Staff only.
router.get(
  '/departures/:id/rooming-list',
  requireRole(Roles.AGENT, Roles.ADMINISTRATOR),
  validate({ params: z.object({ id: z.coerce.number().int().positive() }), query: z.object({ format: z.enum(['json', 'csv']).optional() }) }),
  controller.roomingList,
);

// ENH-01 (KAN-106): waiting list. Customers join, see and leave their own entries; staff see a departure's list
// and offer places by hand.
const idParam = validate({ params: z.object({ id: z.coerce.number().int().positive() }) });
router.post('/waitlist', requireRole(Roles.CUSTOMER), validate({ body: waitlistJoinSchema }), controller.joinWaitlist);
router.get('/waitlist', requireRole(Roles.CUSTOMER), controller.myWaitlist);
router.delete('/waitlist/:id', requireRole(Roles.CUSTOMER), idParam, controller.leaveWaitlist);
router.get('/departures/:id/waitlist', requireRole(Roles.AGENT, Roles.ADMINISTRATOR), idParam, controller.departureWaitlist);
router.post('/waitlist/:id/offer', requireRole(Roles.AGENT, Roles.ADMINISTRATOR), idParam, controller.offerWaitlist);

// ENH-06 (KAN-111): a phone booking's hold extended to the agency's maximum, for a payment link.
router.post('/bookings/:ref/extend-hold', requireRole(Roles.AGENT, Roles.ADMINISTRATOR), refParam, controller.extendHold);

// FR-BKG-06: what the cancellation would refund, then the cancellation itself.
router.get('/bookings/:ref/refund-quote', anyone, refParam, controller.refundQuote);
router.post('/bookings/:ref/cancel', anyone, refParam, validate({ body: bookingCancelSchema }), controller.cancel);

module.exports = router;
