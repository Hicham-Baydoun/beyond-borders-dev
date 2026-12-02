// M1 Accounts and Access routes. Mounted under /api/v1.
// /auth, /staff (FR-ACC-06) and /branches.
const express = require('express');
const { rateLimit } = require('express-rate-limit');
const env = require('../../config/env');
const { Roles, publicRoute, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const challenge = require('./turnstile');
const schemas = require('./schemas');
const controller = require('./controller');

const router = express.Router();

// Stricter limit for the endpoints people could brute-force or use to send spam emails.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  skip: () => env.NODE_ENV === 'test',
  handler: (_req, res) =>
    res.status(429).json({ error: 'Too many attempts from your network. Wait 15 minutes, then try again.' }),
});

router.post(
  '/auth/register',
  publicRoute,
  authLimiter,
  challenge,
  validate({ body: schemas.register }),
  controller.register,
);
router.post('/auth/confirm', publicRoute, validate({ body: schemas.token }), controller.confirm);
router.post(
  '/auth/confirm/resend',
  publicRoute,
  authLimiter,
  challenge,
  validate({ body: schemas.resend }),
  controller.resend,
);
router.post('/auth/login', publicRoute, authLimiter, validate({ body: schemas.login }), controller.login);
router.post('/auth/logout', publicRoute, controller.logout);
router.get('/auth/me', requireRole(Roles.CUSTOMER, Roles.AGENT, Roles.ADMINISTRATOR, Roles.SUPER_ADMIN), controller.me);

// FR-ACC-05 forgotten password (also completes staff invitations)
router.post(
  '/auth/password/forgot',
  publicRoute,
  authLimiter,
  challenge,
  validate({ body: schemas.resend }),
  controller.forgotPassword,
);
router.post(
  '/auth/password/reset',
  publicRoute,
  authLimiter,
  validate({ body: schemas.resetPassword }),
  controller.resetPassword,
);

// FR-ACC-06 staff accounts. Administrators and super admins; the service limits a branch administrator
// to the agents of their own branch.
const admin = requireRole(Roles.ADMINISTRATOR);
const idParam = validate.id;
router.get('/staff', admin, validate({ query: schemas.staffListQuery }), controller.listStaff);
router.post('/staff', admin, validate({ body: schemas.staffCreate }), controller.createStaff);
router.patch('/staff/:id', admin, idParam, validate({ body: schemas.staffUpdate }), controller.updateStaff);
router.post('/staff/:id/deactivate', admin, idParam, controller.deactivateStaff);
router.post('/staff/:id/invitation', admin, idParam, controller.resendStaffInvitation);
// Super admin only: set a new password for a staff member. Passwords are never shown, only replaced.
router.post(
  '/staff/:id/password',
  requireRole(Roles.SUPER_ADMIN),
  idParam,
  validate({ body: schemas.staffSetPassword }),
  controller.setStaffPassword,
);

// Branches: a branch administrator can read their own branch; only a super admin changes them.
const superAdmin = requireRole(Roles.SUPER_ADMIN);
router.get('/branches', admin, controller.listBranches);
router.post('/branches', superAdmin, validate({ body: schemas.branchCreate }), controller.createBranch);
router.patch('/branches/:id', superAdmin, idParam, validate({ body: schemas.branchUpdate }), controller.updateBranch);
router.post('/branches/:id/deactivate', superAdmin, idParam, controller.deactivateBranch);
router.post('/branches/:id/reactivate', superAdmin, idParam, controller.reactivateBranch);

const privacy = require('./privacy');
const { z } = require('zod');
const { handle, sessionCall, actor } = require('../../lib/http');
const twoStep = require('./twoStep');
const customer = requireRole(Roles.CUSTOMER);
router.patch(
  '/profile/language',
  customer,
  validate({ body: z.object({ language: z.enum(['en', 'ar']) }) }),
  controller.updateLanguage,
);
router.get(
  '/profile/export',
  customer,
  validate({ query: z.object({ format: z.enum(['json', 'pdf']).default('json') }) }),
  handle(async (req, res) => {
    const data = await privacy.exportData(req.user.id);
    const format = req.query.format;
    res.set('Cache-Control', 'private, no-store').attachment('beyond-borders-data.' + format);
    if (format === 'pdf') return res.type('application/pdf').send(privacy.toPdf(data));
    res.json(data);
  }),
);
router.delete(
  '/profile',
  customer,
  authLimiter,
  validate({ body: z.object({ password: z.string().min(1).max(128) }) }),
  handle(async (req, res) => {
    await privacy.remove(req.user.id, req.body.password);
    await sessionCall((cb) => req.session.destroy(cb));
    res.clearCookie('bbtms.sid').sendStatus(204);
  }),
);

// ENH-12 (KAN-117): booking updates on WhatsApp, chosen by the customer.
const service = require('./service');

// The open branches a visitor can choose when they register (name and city only).
router.get('/branches/open', publicRoute, handle(async (_req, res) => res.json({ branches: await service.openBranches() })));

// The customer's branch: its staff see the customer and their online bookings. The customer may change it.
router.get('/profile/branch', customer, handle(async (req, res) => res.json(await service.ownBranch(req.user.id))));
router.put('/profile/branch', customer, validate({ body: z.object({ branchId: z.coerce.number({ invalid_type_error: 'Choose a branch.' }).int().positive('Choose a branch.') }) }), handle(async (req, res) =>
  res.json({ ...(await service.setOwnBranch(req.user, req.body.branchId)), message: 'Your branch is saved.' })));
router.get('/profile/whatsapp', customer, handle(async (req, res) => res.json(await service.whatsappPreference(req.user.id))));
router.put('/profile/whatsapp', customer, validate({ body: z.object({ optIn: z.boolean({ required_error: 'Say whether you want WhatsApp updates.' }) }) }), handle(async (req, res) =>
  res.json(await service.setWhatsappOptIn(req.user, req.body.optIn))));

// KAN-122: two-step sign-in for staff.
router.post('/auth/two-step', publicRoute, authLimiter, validate({ body: z.object({ code: z.string().min(1).max(64) }) }), controller.verifyMfa);
router.post('/staff/:id/two-step/reset', superAdmin, validate.id, handle(async (req, res) => {
  await twoStep.change(req.params.id, actor(req), true);
  res.sendStatus(204);
}));
router.put('/staff/:id/two-step', admin, validate.id, validate({ body: z.object({ required: z.boolean() }) }), handle(async (req, res) => {
  await twoStep.change(req.params.id, actor(req), false, req.body.required);
  res.sendStatus(204);
}));
module.exports = router;

