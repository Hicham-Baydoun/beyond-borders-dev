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

// FR-ADM-02: administrators search the audit log. No route changes it; writes answer 405.
// ENH-09 (KAN-114): agency settings (for now: the review emails on or off).
router.get('/admin/settings', admin, controller.getSettings);
router.patch(
  '/admin/settings',
  admin,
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

router.get('/admin/audit', admin, validate({ query: schemas.auditQuery }), controller.listAudit);
router.all(['/admin/audit', '/admin/audit/:id'], admin, controller.auditReadOnly);

// NFR-AVA-01 planned maintenance. The upcoming list is public: the site banner shows it to everyone.
router.get('/maintenance/upcoming', publicRoute, controller.upcomingMaintenance);
router.get('/admin/maintenance', admin, controller.listMaintenance);
router.post('/admin/maintenance', admin, validate({ body: schemas.maintenanceCreate }), controller.scheduleMaintenance);
router.post('/admin/maintenance/:id/cancel', admin, idParam, controller.cancelMaintenance);
router.patch(
  '/admin/maintenance/:id/actual',
  admin,
  idParam,
  validate({ body: schemas.maintenanceActual }),
  controller.recordActualMaintenance,
);

module.exports = router;
