// M1 Accounts and Access: turns HTTP requests into service calls.
const clock = require('../../lib/clock');
const { handle, sessionCall, actor } = require('../../lib/http');
const service = require('./service');

const twoStep = require('./twoStep');
const { Events, emit } = require('../../lib/eventBus');
async function signedIn(req, user, mfaVersion) {
  await sessionCall(cb => req.session.regenerate(cb));
  const now = clock.now().getTime();
  req.session.user = { kind: user.kind, id: user.id, role: user.role, name: user.name, loginAt: now, lastSeen: now, mfaVersion };
  await sessionCall(cb => req.session.save(cb));
}
const SESSION_COOKIE = 'bbtms.sid';

module.exports = {
  register: handle(async (req, res) => {
    const customer = await service.register(req.body);
    res.status(201).json({
      customer,
      message:
        customer.status === 'ACTIVE'
          ? 'Your account is ready. You can log in now.'
          : 'Check your email to confirm your account. The link is valid for 24 hours.',
    });
  }),

  confirm: handle(async (req, res) => {
    await service.confirmEmail(req.body.token);
    res.json({ message: 'Your email is confirmed. You can log in now.' });
  }),

  resend: handle(async (req, res) => {
    await service.resendConfirmation(req.body.email);
    res.json({
      message: 'If this email has an account waiting for confirmation, we sent a new link. Check your inbox.',
    });
  }),

  login: handle(async (req, res) => {
    const user = await service.login(req.body, { ip: req.ip });
    const step = user.kind === 'STAFF' && await twoStep.begin(user.id);
    if (step) {
      await sessionCall(cb => req.session.regenerate(cb));
      req.session.pendingMfa = step.pending;
      await sessionCall(cb => req.session.save(cb));
      return res.set('Cache-Control', 'no-store').json({ challenge: step.challenge });
    }
    await signedIn(req, user);
    res.json({ user });
  }),

  verifyMfa: handle(async (req, res) => {
    const pending = req.session.pendingMfa;
    const codes = await twoStep.verify(pending, req.body.code);
    const user = await service.getSessionUser({ kind: 'STAFF', id: pending.id, loginAt: pending.at, mfaVersion: pending.version });
    if (!user) throw require('../../lib/errors').unauthorized('Your account changed. Sign in again.');
    await signedIn(req, user, pending.version);
    emit(Events.LOGIN_SUCCEEDED, { kind: 'STAFF', id: user.id, name: user.name });
    res.set('Cache-Control', 'no-store').json({ user, recoveryCodes: codes });
  }),
  forgotPassword: handle(async (req, res) => {
    await service.requestPasswordReset(req.body.email);
    res.json({ message: 'If this email is registered, we have sent you a link. It works for 30 minutes.' });
  }),

  resetPassword: handle(async (req, res) => {
    await service.resetPassword(req.body);
    res.json({ message: 'Your password is saved. Log in with your new password.' });
  }),

  // ---------- Staff accounts (FR-ACC-06) ----------

  listStaff: handle(async (req, res) => {
    res.json({ staff: await service.listStaff(actor(req), req.query) });
  }),

  createStaff: handle(async (req, res) => {
    const { staff, emailSent } = await service.createStaff(req.body, actor(req));
    res.status(201).json({
      staff,
      emailSent,
      message: emailSent
        ? `Account created. ${staff.fullName} will get an email to choose a password (valid for 24 hours).`
        : 'Account created, but the invitation email could not be sent. Use "Send invitation again" in a moment.',
    });
  }),

  updateStaff: handle(async (req, res) => {
    res.json({ staff: await service.updateStaff(req.params.id, req.body, actor(req)) });
  }),

  deactivateStaff: handle(async (req, res) => {
    const staff = await service.deactivateStaff(req.params.id, actor(req));
    res.json({ staff, message: `${staff.fullName} can no longer log in. Any open session ended.` });
  }),

  setStaffPassword: handle(async (req, res) => {
    const { staff, emailSent } = await service.setStaffPassword(req.params.id, req.body.newPassword, actor(req));
    res.json({
      staff,
      message: `New password saved. ${staff.fullName} was logged out everywhere${emailSent ? ' and told by email' : ''}. Give them the password privately.`,
    });
  }),

  resendStaffInvitation: handle(async (req, res) => {
    const { emailSent } = await service.resendStaffInvitation(req.params.id, actor(req));
    if (!emailSent) return res.status(502).json({ error: 'The email could not be sent. Try again in a few minutes.' });
    res.json({ message: 'A new invitation email is on its way. The link is valid for 24 hours.' });
  }),

  // ---------- Branches ----------

  listBranches: handle(async (req, res) => {
    res.json({ branches: await service.listBranches(actor(req)) });
  }),

  createBranch: handle(async (req, res) => {
    const branch = await service.createBranch(req.body, actor(req));
    res
      .status(201)
      .json({ branch, message: `${branch.name} is ready. Add its administrator and agents on the Staff page.` });
  }),

  updateBranch: handle(async (req, res) => {
    res.json({ branch: await service.updateBranch(req.params.id, req.body, actor(req)) });
  }),

  deactivateBranch: handle(async (req, res) => {
    const branch = await service.deactivateBranch(req.params.id, actor(req));
    res.json({ branch, message: `${branch.name} is closed. Its past bookings and payments stay in the reports.` });
  }),

  reactivateBranch: handle(async (req, res) => {
    const branch = await service.reactivateBranch(req.params.id, actor(req));
    res.json({ branch, message: `${branch.name} is open again.` });
  }),

  logout: handle(async (req, res) => {
    if (req.session) await sessionCall((cb) => req.session.destroy(cb));
    res.clearCookie(SESSION_COOKIE);
    res.status(204).end();
  }),

  // The session guard has already reloaded the account; requireRole made sure there is one.
  me: (req, res) => res.json({ user: req.user }),
  updateLanguage: handle(async (req, res) => {
    const preference = await service.updateLanguage(req.user.id, req.body.language);
    res.json(preference);
  }),
};

