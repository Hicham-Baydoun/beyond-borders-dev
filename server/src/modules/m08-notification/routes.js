// M8 Notification routes. Mounted under /api/v1. M8 mostly listens to events; these let administrators see the
// email outbox and send a FAILED email again (FR-NOT-01, Table 27).
const express = require('express');
const { z } = require('zod');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
const admin = requireRole(Roles.ADMINISTRATOR);

router.get('/admin/emails', admin, validate({ query: z.object({ status: z.enum(['WAITING', 'SENT', 'FAILED']).optional() }) }), controller.list);
router.post('/admin/emails/:id/resend', admin, validate.id, controller.resend);

module.exports = router;
