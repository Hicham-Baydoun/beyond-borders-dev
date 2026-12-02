// M11 Administration and Audit routes. Mounted under /api/v1.
// Resources: /admin/audit (FR-ADM-02, read only), /admin/maintenance and /maintenance (NFR-AVA-01).
// /admin/cancellation-policy (FR-ADM-04).
const express = require('express');
const { z } = require('zod');
const { cancellationPolicySchema, expenseQuerySchema, expenseSchema, expenseUpdateSchema } = require('@bb/shared');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const schemas = require('./schemas');
const controller = require('./controller');

const router = express.Router();
const admin = requireRole(Roles.ADMINISTRATOR);
// The whole agency's functions: settings, the audit log and planned maintenance. Branch administrators get 403.
const headOffice = requireRole(Roles.SUPER_ADMIN);
const idParam = validate.id;

// FR-ADM-04: administrators see the policy; only head office (super admin) changes it, since it applies to
// every branch.
router.get('/admin/cancellation-policy', admin, controller.getPolicy);
router.put('/admin/cancellation-policy', requireRole(Roles.SUPER_ADMIN), validate({ body: cancellationPolicySchema }), controller.setPolicy);

// BRN-05: branch running costs. Branch administrators: their own branch; super admins: every branch. Agents: 403.
router.get('/admin/expenses', admin, validate({ query: expenseQuerySchema }), controller.listExpenses);
router.post('/admin/expenses', admin, validate({ body: expenseSchema }), controller.addExpense);
router.patch('/admin/expenses/:id', admin, idParam, validate({ body: expenseUpdateSchema }), controller.updateExpense);
router.delete('/admin/expenses/:id', admin, idParam, controller.deleteExpense);

// ALERT-01 (KAN-101): payments and refunds to act on. Agents: 403.
router.get('/admin/alerts', admin, validate({ query: schemas.alertQuery }), controller.listAlerts);
router.get('/admin/alerts/summary', admin, controller.alertSummary);
router.post('/admin/alerts/:id/handled', admin, idParam, controller.handleAlert);

// ENH-09 (KAN-114): agency settings (review emails on or off, payment link hold). Super admins only.
router.get('/admin/settings', headOffice, controller.getSettings);
router.patch(
  '/admin/settings',
  headOffice,
  validate({
    body: z
      .object({
        reviewEmails: z.boolean().optional(),
        paymentLinkHoldHours: z.coerce
          .number({ invalid_type_error: 'Enter a number of hours from 1 to 72.' })
          .int('Enter a whole number of hours from 1 to 72.')
          .min(1, 'Enter a number of hours from 1 to 72.')
          .max(72, 'Enter a number of hours from 1 to 72.')
          .optional(),
      })
      .refine((v) => Object.keys(v).length > 0, 'Change a setting, then save.'),
  }),
  controller.updateSettings,
);

// FR-ADM-02: super admins search the audit log (it records every branch). No route changes it; writes answer 405.
router.get('/admin/audit', headOffice, validate({ query: schemas.auditQuery }), controller.listAudit);
router.all(['/admin/audit', '/admin/audit/:id'], headOffice, controller.auditReadOnly);

// NFR-AVA-01 planned maintenance takes the whole site down, so only super admins plan it. The upcoming list is
// public: the site banner shows it to everyone.
router.get('/maintenance/upcoming', publicRoute, controller.upcomingMaintenance);
router.get('/admin/maintenance', headOffice, controller.listMaintenance);
router.post('/admin/maintenance', headOffice, validate({ body: schemas.maintenanceCreate }), controller.scheduleMaintenance);
router.post('/admin/maintenance/:id/cancel', headOffice, idParam, controller.cancelMaintenance);
router.patch(
  '/admin/maintenance/:id/actual',
  headOffice,
  idParam,
  validate({ body: schemas.maintenanceActual }),
  controller.recordActualMaintenance,
);

module.exports = router;
