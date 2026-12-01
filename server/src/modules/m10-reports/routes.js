// M10 Reports routes. Mounted under /api/v1.
// /reports/overview (staff dashboard), /reports/sales (FR-REP-01), /reports/cancellations (FR-REP-02), /reports/profit (BRN-04). Administrators and super admins; the service
// limits a branch administrator to their own branch.
const express = require('express');
const { z } = require('zod');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();

const overviewQuery = z.object({
  period: z.enum(['month', 'lastMonth', 'year'], { errorMap: () => ({ message: 'Choose this month, last month or this year.' }) }).default('month'),
});

// Report periods: agency calendar days, both ends included.
const day = (msg) => z.string({ required_error: msg }).regex(/^\d{4}-\d{2}-\d{2}$/, msg);
const reportQuery = z
  .object({
    from: day('Choose the first day of the period.'),
    to: day('Choose the last day of the period.'),
    branchId: z.union([z.literal('online'), z.coerce.number().int().positive()]).optional(),
    // FR-REP-03: the same report as a download.
    format: z.enum(['json', 'csv', 'pdf'], { errorMap: () => ({ message: 'Export as csv or pdf.' }) }).optional(),
  })
  .refine((q) => q.to >= q.from, { path: ['to'], message: 'The end date must be after the start date.' });
const salesQuery = reportQuery.and(
  z.object({
    groupBy: z.enum(['day', 'month', 'destination'], { errorMap: () => ({ message: 'Group by day, month or destination.' }) }).default('month'),
    // ENH-05 (KAN-110): only the bookings that used this promo code.
    promoCodeId: z.coerce.number().int().positive().optional(),
  }),
);

router.get('/reports/occupancy', requireRole(Roles.ADMINISTRATOR), validate({ query: reportQuery }), controller.occupancy);
router.get('/reports/agents', requireRole(Roles.ADMINISTRATOR), validate({ query: reportQuery }), controller.agents);
router.get('/reports/sales', requireRole(Roles.ADMINISTRATOR), validate({ query: salesQuery }), controller.sales);
router.get('/reports/cancellations', requireRole(Roles.ADMINISTRATOR), validate({ query: reportQuery }), controller.cancellations);
router.get('/reports/profit', requireRole(Roles.ADMINISTRATOR), validate({ query: reportQuery }), controller.profit);

// Administrators and super admins; the service limits a branch administrator to their own branch.
router.get('/reports/overview', requireRole(Roles.ADMINISTRATOR), validate({ query: overviewQuery }), controller.overview);

module.exports = router;
