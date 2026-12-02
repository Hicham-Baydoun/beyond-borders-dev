// M5 Payment routes. Mounted under /api/v1.
const express = require('express');
const { z } = require('zod');
const { bookingReferenceSchema, cardDetailsSchema, cardPaymentSchema, officePaymentSchema, refundCompleteSchema } = require('@bb/shared');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
const staff = requireRole(Roles.AGENT, Roles.ADMINISTRATOR);

// FR-PAY-01: the customer pays their own booking on Stripe's page.
router.post('/payments/checkout', requireRole(Roles.CUSTOMER), validate({ body: z.object({ reference: bookingReferenceSchema }) }), controller.checkout);

// CARD_PAYMENTS=demo: which card flow the pay sections show (public: the pay-by-link page has no login), and the
// card form on our own page. The card number is never stored; only its brand and last 4 digits.
router.get('/payments/options', publicRoute, controller.options);
router.post('/payments/card', requireRole(Roles.CUSTOMER), validate({ body: cardPaymentSchema }), controller.payByCard);

// ENH-06 (KAN-111): pay-by-link. Staff send it; the customer opens and pays it without logging in (the token is the
// key, bound to one booking and ending with its hold).
const tokenParam = validate({ params: z.object({ token: z.string().min(20).max(100) }) });
router.post('/payments/links', requireRole(Roles.AGENT, Roles.ADMINISTRATOR), validate({ body: z.object({ reference: bookingReferenceSchema }) }), controller.sendLink);
router.get('/pay/:token', publicRoute, tokenParam, controller.openLink);
router.post('/pay/:token/checkout', publicRoute, tokenParam, controller.linkCheckout);
router.post('/pay/:token/card', publicRoute, tokenParam, validate({ body: cardDetailsSchema }), controller.linkCard);

// FR-PAY-03: called by Stripe. No session and no role: the Stripe signature is the authentication.
router.post('/payments/webhook', publicRoute, controller.webhook);

// FR-PAY-04: an agent records a cash or bank-transfer payment. Customers get 403.
router.post('/payments/office', staff, validate({ body: officePaymentSchema }), controller.recordOffice);

// FR-PAY-06: the agents' refund to-do list, and recording a cash or transfer refund as paid.
router.get('/payments/refunds', staff, validate({ query: z.object({ status: z.enum(['PENDING', 'COMPLETED']).optional(), branchId: z.union([z.literal('online'), z.coerce.number().int().positive()]).optional() }) }), controller.listRefunds);
// KAN-101: administrators send a failed card refund again (the same refund, never a second one).
router.post('/payments/refunds/:id/retry', requireRole(Roles.ADMINISTRATOR), validate.id, controller.retryRefund);
router.post('/payments/refunds/:id/complete', staff, validate.id, validate({ body: refundCompleteSchema }), controller.completeRefund);

module.exports = router;
