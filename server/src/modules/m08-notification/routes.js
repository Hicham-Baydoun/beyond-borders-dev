// M8 Notification routes. Mounted under /api/v1. M8 mostly listens to events; these let head office (super admins)
// see the email outbox and send a FAILED email again (FR-NOT-01, Table 27). The outbox holds the emails of every
// branch's customers, so branch administrators get 403.
const express = require('express');
const { z } = require('zod');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
const admin = requireRole(Roles.SUPER_ADMIN);

router.get(
  '/admin/emails',
  admin,
  // channel: ENH-12 (KAN-117), emails or WhatsApp messages.
  validate({ query: z.object({ status: z.enum(['WAITING', 'SENT', 'FAILED']).optional(), channel: z.enum(['EMAIL', 'WHATSAPP']).optional() }) }),
  controller.list,
);
// ENH-12 (KAN-117): whether the sign-up and profile pages offer WhatsApp updates.
router.get('/channels', publicRoute, controller.channels);
router.post('/admin/emails/:id/resend', admin, validate.id, controller.resend);

module.exports = router;
