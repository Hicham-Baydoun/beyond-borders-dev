// M1 Accounts and Access: business rules. Other modules call these functions, never the repository.
// FR-ACC-01 registration, FR-ACC-02 email confirmation, FR-ACC-03 login and lockout.
const bcrypt = require('bcryptjs');
const env = require('../../config/env');
const clock = require('../../lib/clock');
const { newToken, hashToken } = require('../../lib/crypto');
// NOT-05: account emails go through the M8 outbox (retried, visible to admins). Loaded on first use: M8 loads
// this module through M4.
const notifications = () => require('../m08-notification/service');
// Queues an account email holding a one-time link valid for `minutes`; true when the first try was sent.
async function sendAccountEmail(message, minutes) {
  const linkExpiresAt = minutes ? new Date(clock.now().getTime() + minutes * 60_000) : null;
  const row = await notifications().queue({ ...message, linkExpiresAt });
  return row?.status === 'SENT';
}
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, unauthorized, forbidden, notFound, conflict, gone, locked } = require('../../lib/errors');
const { NEEDS_BRANCH } = require('@bb/shared');
const { escapeHtml } = require('../../lib/format');
const { internationalNumber } = require('../../adapters/whatsapp');
const repo = require('./repository');

const BCRYPT_COST = 12;
const MAX_FAILED_LOGINS = 5;
const LOCK_MINUTES = 15;
const CONFIRM_HOURS = 24;

const MSG = {
  duplicate: 'An account with this email already exists. Log in with it instead.',
  duplicateStaff: 'An account with this email already exists. Use another email address.',
  wrongLogin: 'Wrong email or password. Check both and try again.',
  locked: `Your account is locked for ${LOCK_MINUTES} minutes because of too many failed attempts. Wait ${LOCK_MINUTES} minutes, then try again.`,
  unconfirmed: 'Please confirm your email address first. We can send you a new link.',
  deactivated: 'This account has been deactivated. Contact your administrator.',
  badLink: 'This confirmation link is not valid. Check that you copied the whole link, or request a new one.',
  usedLink: 'This link has already been used. You can log in now.',
  expiredLink: 'This link has expired. Request a new confirmation email.',
};

// Compared against when the email is unknown, so a wrong email takes as long as a wrong password.
let dummyHash;
const getDummyHash = async () => (dummyHash ??= await bcrypt.hash('not-a-real-password-1', BCRYPT_COST));

const { addMinutes } = require('../../lib/clock');

// For .catch() on a create or update: a unique-key clash (Prisma P2002) becomes a 409 with this message.
const onDuplicate = (message) => (err) => {
  if (err?.code === 'P2002') throw conflict(message);
  throw err;
};

// What changed, for the audit events: { field: { from, to } } for every field whose value is different.
const changesFrom = (before, data) =>
  Object.fromEntries(
    Object.entries(data)
      .filter(([k, v]) => before[k] !== v)
      .map(([k, v]) => [k, { from: before[k], to: v }]),
  );

// Shape returned by /auth/me and set as req.user. role: CUSTOMER | AGENT | ADMINISTRATOR | SUPER_ADMIN.
// branchId / branchName: the staff member's branch; null for customers (their branch is on the profile, never used
// for access) and super admins.
function sessionUser(kind, account) {
  const staff = kind === 'STAFF';
  return {
    kind,
    id: account.id,
    role: staff ? account.role : 'CUSTOMER',
    name: account.fullName,
    email: account.email,
    branchId: staff ? (account.branchId ?? null) : null,
    branchName: staff ? (account.branch?.name ?? null) : null,
    ...(kind === 'CUSTOMER' && { language: account.language ?? 'en' }), // ENH-11 (KAN-116)
  };
}

// Emails are unique across customers and staff (FR-ACC-03 lookup order: staff first).
async function findAccountByEmail(email) {
  const staff = await repo.findStaffByEmail(email);
  if (staff) return { kind: 'STAFF', account: staff };
  const customer = await repo.findCustomerByEmail(email);
  if (customer) return { kind: 'CUSTOMER', account: customer };
  return null;
}

// One helper for every emailed link (FR-ACC-02, FR-ACC-05, FR-ACC-06, later FR-CUS-01).
// Stores only the SHA-256 of the token and returns the link to put in the email.
// owner: { customerId } or { staffId }
async function issueToken(purpose, owner, minutes, pagePath) {
  const { token, tokenHash } = newToken();
  await repo.createToken({ purpose, tokenHash, expiresAt: addMinutes(clock.now(), minutes), ...owner });
  const link = `${env.CLIENT_URL}${pagePath}${pagePath.includes('?') ? '&' : '?'}token=${encodeURIComponent(token)}`;
  if (env.NODE_ENV === 'development') console.log(`[dev] ${purpose} link: ${link}`);
  return link;
}

// ---------- ENH-06 (KAN-111): payment links ----------
// A PAYMENT_LINK token pays one booking (bookingId) and ends with its hold. Only the SHA-256 is stored, like every
// other token. Returns the raw token for the link M5 emails.
async function issuePaymentLinkToken(bookingId, expiresAt) {
  const { token, tokenHash } = newToken();
  await repo.createToken({ purpose: 'PAYMENT_LINK', tokenHash, expiresAt, bookingId });
  return token;
}
// The token row for a link, or null (unknown, tampered or another kind of token).
async function findPaymentLinkToken(token) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{20,100}$/.test(token)) return null;
  const row = await repo.findToken(hashToken(token));
  return row?.purpose === 'PAYMENT_LINK' && row.bookingId ? row : null;
}
// The hold was extended: the booking's unused links last as long. Paid: they are used up.
const extendPaymentLinkTokens = (bookingId, expiresAt) => repo.updateBookingTokens(bookingId, { expiresAt });
const usePaymentLinkTokens = (bookingId) => repo.updateBookingTokens(bookingId, { usedAt: clock.now() });

async function sendConfirmation(customer) {
  const link = await issueToken('CONFIRM_EMAIL', { customerId: customer.id }, CONFIRM_HOURS * 60, '/confirm');
  const arabic = customer.language === 'ar';
  await sendAccountEmail(
    {
      to: customer.email,
      subject: arabic ? 'تأكيد حسابك في بيوند بوردرز' : 'Confirm your Beyond Borders account',
      text: arabic
        ? `مرحباً ${customer.fullName}،\n\nأكد بريدك الإلكتروني لتفعيل حسابك:\n${link}\n\nالرابط صالح لاستخدام واحد وينتهي بعد ${CONFIRM_HOURS} ساعة.\n\nبيوند بوردرز للسفر`
        : `Hello ${customer.fullName},\n\nConfirm your email address to activate your account:\n${link}\n\nThe link works once and expires in ${CONFIRM_HOURS} hours.\n\nBeyond Borders Travel`,
      html: arabic
        ? `<div dir="rtl" lang="ar"><p>مرحباً ${escapeHtml(customer.fullName)}،</p><p>أكد بريدك الإلكتروني لتفعيل حسابك:</p><p><a href="${link}">تأكيد بريدي الإلكتروني</a></p><p>الرابط صالح لاستخدام واحد وينتهي بعد ${CONFIRM_HOURS} ساعة.</p><p>بيوند بوردرز للسفر</p></div>`
        : `<p>Hello ${escapeHtml(customer.fullName)},</p><p>Confirm your email address to activate your account:</p><p><a href="${link}">Confirm my email</a></p><p>The link works once and expires in ${CONFIRM_HOURS} hours.</p><p>Beyond Borders Travel</p>`,
    },
    CONFIRM_HOURS * 60,
  );
}

// FR-ACC-01. Public registration only ever creates customers.
// The account waits for the emailed link (FR-ACC-02), unless REQUIRE_EMAIL_CONFIRMATION=false (a site with no mail
// provider yet): it is then active at once and no email is sent.
// branchId: the open branch the customer chose; its staff see the customer from now on.
async function register({ fullName, email, phone, password, language = 'en', whatsappOptIn = false, branchId }) {
  if (await findAccountByEmail(email)) throw conflict(MSG.duplicate);
  const branch = await getOpenBranch(branchId);
  const customer = await repo
    .createCustomer({
      fullName,
      email,
      phone,
      phoneDigits: phone.replace(/\D/g, ''),
      language,
      branchId: branch.id,
      whatsappOptIn, // ENH-12 (KAN-117)
      passwordHash: await bcrypt.hash(password, BCRYPT_COST),
      status: env.REQUIRE_EMAIL_CONFIRMATION ? 'UNCONFIRMED' : 'ACTIVE',
    })
    .catch(onDuplicate(MSG.duplicate)); // two registrations at the same moment
  if (customer.status === 'UNCONFIRMED') await sendConfirmation(customer);
  emit(Events.CUSTOMER_REGISTERED, { customerId: customer.id });
  return { id: customer.id, email: customer.email, status: customer.status };
}

async function updateLanguage(customerId, language) {
  return repo.updateCustomerLanguage(customerId, language);
}

// FR-ACC-02
async function confirmEmail(token) {
  const record = await repo.findToken(hashToken(token));
  if (!record || record.purpose !== 'CONFIRM_EMAIL' || !record.customerId) throw badRequest(MSG.badLink);
  if (record.usedAt) throw conflict(MSG.usedLink);
  const now = clock.now();
  if (record.expiresAt <= now) throw gone(MSG.expiredLink);
  const result = await repo.useConfirmToken(record.id, record.customerId, now);
  // 'not_unconfirmed': already active (another link was used) or deactivated; the link never changes the status.
  if (result !== 'ok') throw conflict(MSG.usedLink);
  emit(Events.CUSTOMER_CONFIRMED, { customerId: record.customerId });
}

// Always succeeds from the caller's view, so it never reveals which emails have accounts.
// Without email confirmation there is nothing to send: a waiting account becomes active at its next login.
async function resendConfirmation(email) {
  if (!env.REQUIRE_EMAIL_CONFIRMATION) return;
  const customer = await repo.findCustomerByEmail(email);
  if (customer && customer.status === 'UNCONFIRMED') await sendConfirmation(customer);
}

// FR-ACC-03. Returns the session user; the controller stores it in a fresh session.
async function login({ email, password }, meta = {}) {
  const found = await findAccountByEmail(email);
  if (!found) {
    await bcrypt.compare(password, await getDummyHash());
    emit(Events.LOGIN_FAILED, { email, reason: 'UNKNOWN_EMAIL', ...meta });
    throw unauthorized(MSG.wrongLogin);
  }
  const { kind, account } = found;
  const now = clock.now();

  if (account.lockedUntil && account.lockedUntil > now) {
    emit(Events.LOGIN_FAILED, { kind, id: account.id, name: account.fullName, reason: 'LOCKED', ...meta });
    throw locked(MSG.locked, { lockedUntil: account.lockedUntil });
  }

  const passwordOk = account.passwordHash ? await bcrypt.compare(password, account.passwordHash) : false;
  if (!passwordOk) {
    // A lock that has run out starts a fresh count. Only clear the exact expired lock we read,
    // so a lock set meanwhile by a concurrent failed login is never wiped.
    if (account.lockedUntil) await repo.clearExpiredLock(kind, account.id, account.lockedUntil);
    const updated = await repo.addFailedLogin(kind, account.id);
    emit(Events.LOGIN_FAILED, { kind, id: account.id, name: account.fullName, reason: 'WRONG_PASSWORD', ...meta });
    if (updated.failedLoginCount >= MAX_FAILED_LOGINS) {
      const lockedUntil = addMinutes(now, LOCK_MINUTES);
      await repo.lockUnlessLocked(kind, account.id, lockedUntil, now);
      emit(Events.ACCOUNT_LOCKED, { kind, id: account.id, lockedUntil, ...meta });
      throw locked(MSG.locked, { lockedUntil });
    }
    throw unauthorized(MSG.wrongLogin);
  }

  if (account.failedLoginCount !== 0 || account.lockedUntil) {
    // Reset only if no active lock appeared since we read the account (a concurrent 5th failure).
    // If one did, refuse this login too, exactly like the lock check at the top.
    const { count } = await repo.resetLoginStateUnlessLocked(kind, account.id, now);
    if (count === 0) {
      emit(Events.LOGIN_FAILED, { kind, id: account.id, name: account.fullName, reason: 'LOCKED', ...meta });
      throw locked(MSG.locked);
    }
  }
  let { status } = account;
  if (status === 'UNCONFIRMED' && !env.REQUIRE_EMAIL_CONFIRMATION) {
    // Registered while confirmation was required; it no longer is, and the password was just checked.
    // Only customers are ever unconfirmed (staff accounts start active). No row changed: the account changed
    // meanwhile (deactivated, or activated by another login), so go by its status now.
    const { count } = await repo.activateUnconfirmedCustomer(account.id);
    status = count === 1 ? 'ACTIVE' : ((await repo.findCustomerById(account.id))?.status ?? 'DEACTIVATED');
  }
  if (status === 'UNCONFIRMED') throw forbidden(MSG.unconfirmed, { code: 'UNCONFIRMED' });
  if (status === 'DEACTIVATED') throw forbidden(MSG.deactivated, { code: 'DEACTIVATED' });

  const user = sessionUser(kind, account);
  if (kind !== 'STAFF' || !require('./twoStep').required(account)) emit(Events.LOGIN_SUCCEEDED, { kind, id: account.id, name: account.fullName, ...meta });
  return user;
}

// Reloads the user on every API request (middleware/sessionGuard.js), so:
// - a deactivated account loses access on its next click (FR-ACC-06, TC-ACC-06-03);
// - a role change applies on the next request (TC-ACC-06-02);
// - a password reset ends sessions started before it (FR-ACC-05).
// sessionData.loginAt is the login time in ms; sessions from before it was recorded count as 0.
async function getSessionUser(sessionData) {
  if (!sessionData) return null;
  const account =
    sessionData.kind === 'STAFF'
      ? await repo.findStaffForSession(sessionData.id)
      : await repo.findCustomerById(sessionData.id);
  if (!account || account.status !== 'ACTIVE') return null;
  if (sessionData.kind === 'STAFF' && (account.enrolled || require('./twoStep').required(account)) && sessionData.mfaVersion !== account.mfaVersion) return null;
  if (account.sessionsRevokedAt && (sessionData.loginAt ?? 0) < account.sessionsRevokedAt.getTime()) return null;
  return sessionUser(sessionData.kind, account);
}

// ---------- FR-ACC-05 Forgotten password ----------

const RESET_MINUTES = 30;
const SET_PASSWORD_HOURS = 24;

Object.assign(MSG, {
  resetBadLink: 'This password link is not valid. Check that you copied the whole link, or request a new one.',
  resetUsed: 'This link has already been used. Request a new link if you still need to change your password.',
  resetExpired: 'This link has expired. Request a new password link and use it within 30 minutes.',
  setExpired: 'This invitation link has expired. Ask your administrator to send you a new one.',
});

// Always ends the same way, whether or not the email has an account (no account enumeration).
// Only active accounts get a link: unconfirmed customers must confirm first, deactivated users are refused.
async function requestPasswordReset(email) {
  const found = await findAccountByEmail(email);
  if (!found || found.account.status !== 'ACTIVE') return;
  const { kind, account } = found;
  const owner = kind === 'STAFF' ? { staffId: account.id } : { customerId: account.id };
  const link = await issueToken('RESET_PASSWORD', owner, RESET_MINUTES, '/reset-password');
  const arabic = kind === 'CUSTOMER' && account.language === 'ar'; // KAN-116
  await sendAccountEmail(
    arabic
      ? {
          to: account.email,
          subject: 'إعادة تعيين كلمة المرور في بيوند بوردرز',
          text: `مرحباً ${account.fullName}،\n\nطلب أحدهم (نرجو أن يكون أنت) إعادة تعيين كلمة المرور. اختر كلمة مرور جديدة هنا:\n${link}\n\nيعمل الرابط مرة واحدة وينتهي بعد ${RESET_MINUTES} دقيقة. إن لم تطلب ذلك فتجاهل هذه الرسالة؛ تبقى كلمة مرورك كما هي.\n\nبيوند بوردرز للسفر`,
          html: `<div dir="rtl" lang="ar"><p>مرحباً ${escapeHtml(account.fullName)}،</p><p>طلب أحدهم (نرجو أن يكون أنت) إعادة تعيين كلمة المرور.</p><p><a href="${link}">اختر كلمة مرور جديدة</a></p><p>يعمل الرابط مرة واحدة وينتهي بعد ${RESET_MINUTES} دقيقة. إن لم تطلب ذلك فتجاهل هذه الرسالة؛ تبقى كلمة مرورك كما هي.</p><p>بيوند بوردرز للسفر</p></div>`,
        }
      : {
      to: account.email,
      subject: 'Reset your Beyond Borders password',
      text: `Hello ${account.fullName},\n\nSomeone (hopefully you) asked to reset your password. Choose a new one here:\n${link}\n\nThe link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.\n\nBeyond Borders Travel`,
      html: `<p>Hello ${escapeHtml(account.fullName)},</p><p>Someone (hopefully you) asked to reset your password.</p><p><a href="${link}">Choose a new password</a></p><p>The link works once and expires in ${RESET_MINUTES} minutes. If you did not ask for this, ignore this email; your password stays the same.</p><p>Beyond Borders Travel</p>`,
    },
    RESET_MINUTES,
  );
  emit(Events.PASSWORD_RESET_REQUESTED, { kind, id: account.id });
}

// Also completes the set-password invitation of new staff (purpose SET_PASSWORD).
async function resetPassword({ token, newPassword }) {
  const record = await repo.findToken(hashToken(token));
  if (!record || !['RESET_PASSWORD', 'SET_PASSWORD'].includes(record.purpose)) throw badRequest(MSG.resetBadLink);
  if (record.usedAt) throw conflict(MSG.resetUsed);
  const now = clock.now();
  if (record.expiresAt <= now) throw gone(record.purpose === 'SET_PASSWORD' ? MSG.setExpired : MSG.resetExpired);
  const passwordHash = await bcrypt.hash(newPassword, BCRYPT_COST);
  const result = await repo.useResetToken(record, passwordHash, now);
  if (result === 'used') throw conflict(MSG.resetUsed);
  if (result === 'deactivated') throw forbidden(MSG.deactivated, { code: 'DEACTIVATED' });
  const kind = record.staffId ? 'STAFF' : 'CUSTOMER';
  emit(Events.PASSWORD_CHANGED, { kind, id: record.staffId ?? record.customerId, purpose: record.purpose });
}

// ---------- FR-ACC-06 Staff accounts, and branches ----------
//
// Who manages whom:
// - SUPER_ADMIN (head office): every branch and every staff account, including other super admins.
// - ADMINISTRATOR (one branch): only the travel agents of their own branch; cannot change roles or branches.
// - AGENT: no staff functions (the route refuses them).
// actor: the logged-in staff member ({ id, name, role, branchId }), also used for the audit events.

Object.assign(MSG, {
  staffNotFound: 'We could not find this staff account. Refresh the list and try again.',
  notYourself: 'You cannot deactivate your own account. Ask another super admin to do it.',
  lastSuperAdmin: 'This is the last active super admin. Make another person a super admin first.',
  alreadyDeactivated: 'This account is already deactivated.',
  agentsOnly:
    'Branch administrators can add and change travel agents only. Ask a super admin to change administrators.',
  onlySuperMoves: 'Only a super admin can change a role or move someone to another branch.',
  noBranch: 'Your account is not linked to a branch. Ask a super admin to add you to one.',
  branchClosed: 'This branch is closed or no longer exists. Choose an open branch.',
  branchNotFound: 'We could not find this branch. Refresh the list and try again.',
  branchDuplicate: 'A branch with this name already exists. Choose another name.',
  branchAlreadyClosed: 'This branch is already deactivated.',
  branchAlreadyOpen: 'This branch is already active.',
});

const isSuper = (actor) => actor.role === 'SUPER_ADMIN';

// For every module that shows branch data (bookings, payments, reports):
// returns null when the user may see all branches, otherwise the one branch id they may see.
//   const branchId = accounts.branchScope(req.user);
//   const where = branchId === null ? {} : { branchId };
function branchScope(user) {
  if (user.role === 'SUPER_ADMIN') return null;
  if (!user.branchId) throw forbidden(MSG.noBranch);
  return user.branchId;
}

// Never sends the password hash out; only whether a password has been set yet.
const staffDto = ({ passwordHash, ...s }) => ({ ...s, hasPassword: Boolean(passwordHash) });
const fieldError = (field, message) =>
  badRequest('Some fields are not valid. Please correct them and try again.', { [field]: [message] });

// filter.branchId: a super admin may narrow the list to one branch.
async function listStaff(actor, filter = {}) {
  const where = isSuper(actor)
    ? filter.branchId
      ? { branchId: filter.branchId }
      : {}
    : { branchId: branchScope(actor) };
  return (await repo.listStaff(where)).map(staffDto);
}

const ROLE_NAMES = { AGENT: 'travel agent', ADMINISTRATOR: 'branch administrator', SUPER_ADMIN: 'super admin' };

async function sendStaffInvitation(staff) {
  const link = await issueToken(
    'SET_PASSWORD',
    { staffId: staff.id },
    SET_PASSWORD_HOURS * 60,
    '/reset-password?welcome=1',
  );
  const where = staff.branch ? ` at ${staff.branch.name}` : '';
  const roleName = `${ROLE_NAMES[staff.role]}${where}`;
  return sendAccountEmail(
    {
      to: staff.email,
      subject: 'Your Beyond Borders staff account',
      text: `Hello ${staff.fullName},\n\nAn account was created for you as ${roleName}. Choose your password here:\n${link}\n\nThe link works once and expires in ${SET_PASSWORD_HOURS} hours.\n\nBeyond Borders Travel`,
      html: `<p>Hello ${escapeHtml(staff.fullName)},</p><p>An account was created for you as ${escapeHtml(roleName)}.</p><p><a href="${link}">Choose my password</a></p><p>The link works once and expires in ${SET_PASSWORD_HOURS} hours.</p><p>Beyond Borders Travel</p>`,
    },
    SET_PASSWORD_HOURS * 60,
  );
}

// The branch a new or changed account ends up in. Super admins never have one; everyone else must.
function resolveBranch(role, branchId) {
  if (role === 'SUPER_ADMIN') return null;
  if (!branchId) throw fieldError('branchId', NEEDS_BRANCH);
  return branchId;
}

async function createStaff({ fullName, email, role, branchId }, actor) {
  if (!isSuper(actor)) {
    if (role !== 'AGENT') throw forbidden(MSG.agentsOnly);
    branchId = branchScope(actor); // branch administrators always add to their own branch
  }
  branchId = resolveBranch(role, branchId);
  if (await findAccountByEmail(email)) throw conflict(MSG.duplicateStaff);
  const staff = await repo
    .createStaff({ fullName, email, role, branchId, status: 'ACTIVE' })
    .catch(onDuplicate(MSG.duplicateStaff));
  if (staff === 'branch_closed') throw conflict(MSG.branchClosed);
  const emailSent = await sendStaffInvitation(staff);
  emit(Events.STAFF_CREATED, { actor, staffId: staff.id, role, branchId });
  return { staff: staffDto(staff), emailSent };
}

// Loads the account and checks that the actor may manage it. Other branches' staff look like they
// do not exist, so a branch administrator learns nothing about them.
async function findManageableStaff(id, actor) {
  const staff = await repo.findStaffById(id);
  if (!staff) throw notFound(MSG.staffNotFound);
  if (isSuper(actor)) return staff;
  if (staff.branchId !== branchScope(actor)) throw notFound(MSG.staffNotFound);
  if (staff.role !== 'AGENT') throw forbidden(MSG.agentsOnly);
  return staff;
}

const changeResult = (updated) => {
  if (updated === 'last_super_admin') throw conflict(MSG.lastSuperAdmin);
  if (updated === 'branch_closed') throw conflict(MSG.branchClosed);
  return updated;
};

async function updateStaff(id, changes, actor) {
  const before = await findManageableStaff(id, actor);
  const data = {};
  if (changes.fullName !== undefined) data.fullName = changes.fullName;

  const movesOrPromotes =
    (changes.role !== undefined && changes.role !== before.role) ||
    (changes.branchId !== undefined && changes.branchId !== before.branchId);
  if (movesOrPromotes) {
    if (!isSuper(actor)) throw forbidden(MSG.onlySuperMoves);
    const role = changes.role ?? before.role;
    const branchId = resolveBranch(role, changes.branchId !== undefined ? changes.branchId : before.branchId);
    if (role !== before.role) data.role = role;
    if (branchId !== before.branchId) data.branchId = branchId;
  }

  const updated = changeResult(await repo.changeStaffKeepingASuperAdmin(id, data));
  const changed = changesFrom(before, data);
  if (Object.keys(changed).length) emit(Events.STAFF_UPDATED, { actor, staffId: id, changed });
  return staffDto(updated);
}

// The deactivated user's sessions end on their next request: getSessionUser refuses any non-active account.
async function deactivateStaff(id, actor) {
  if (id === actor.id) throw conflict(MSG.notYourself);
  const before = await findManageableStaff(id, actor);
  if (before.status === 'DEACTIVATED') throw conflict(MSG.alreadyDeactivated);
  const updated = changeResult(
    await repo.changeStaffKeepingASuperAdmin(id, { status: 'DEACTIVATED', sessionsRevokedAt: clock.now() }),
  );
  emit(Events.STAFF_DEACTIVATED, { actor, staffId: id });
  return staffDto(updated);
}

// Super admin only (the route checks the role). Passwords are stored as bcrypt hashes and can never be shown;
// a super admin can only replace one. The person's sessions end, and they get an email so a change they did
// not expect is noticed. The audit event never contains the password.
async function setStaffPassword(id, newPassword, actor) {
  if (id === actor.id) throw conflict('To change your own password, use "Forgot password?" on the login page.');
  const staff = await findManageableStaff(id, actor);
  if (staff.status !== 'ACTIVE')
    throw conflict('This account is deactivated. Reactivate it before setting a password.');
  const updated = await repo.setStaffPassword(id, await bcrypt.hash(newPassword, BCRYPT_COST), clock.now());
  if (!updated) throw conflict('This account was deactivated a moment ago. Refresh the list.');
  emit(Events.STAFF_PASSWORD_SET, { actor, staffId: id });
  const emailSent = await sendAccountEmail({
    to: staff.email,
    subject: 'Your Beyond Borders password was changed',
    text: `Hello ${staff.fullName},\n\nAn administrator (${actor.name}) set a new password for your staff account. You were logged out on every device; log in with the new password they give you.\n\nIf you did not expect this, contact your administrator.\n\nBeyond Borders Travel`,
    html: `<p>Hello ${escapeHtml(staff.fullName)},</p><p>An administrator (${escapeHtml(actor.name)}) set a new password for your staff account. You were logged out on every device; log in with the new password they give you.</p><p>If you did not expect this, contact your administrator.</p><p>Beyond Borders Travel</p>`,
  });
  return { staff: staffDto(updated), emailSent };
}

// Sends a fresh set-password link, for a lost or expired invitation.
async function resendStaffInvitation(id, actor) {
  const staff = await findManageableStaff(id, actor);
  if (staff.status !== 'ACTIVE') throw conflict('This account is deactivated, so it cannot get an invitation.');
  if (staff.passwordHash)
    throw conflict('This person has already set a password. They can use "Forgot password" on the login page.');
  const emailSent = await sendStaffInvitation(staff);
  emit(Events.STAFF_INVITED, { actor, staffId: id });
  return { emailSent };
}

// ---------- Branches (super admin manages; a branch administrator sees only their own) ----------

const branchDto = ({ _count, ...b }) => ({ ...b, activeStaff: _count?.staff ?? 0 });

async function listBranches(actor) {
  const where = isSuper(actor) ? {} : { id: branchScope(actor) };
  return (await repo.listBranches(where)).map(branchDto);
}

// For the dashboard (M10): each visible branch with its team, plus the head office (super admins).
// A branch administrator gets only their own branch.
async function branchTeams(actor) {
  const [branches, counts] = await Promise.all([listBranches(actor), repo.activeStaffCounts()]);
  const count = (branchId, role) => counts.find((r) => r.branchId === branchId && r.role === role)?.total ?? 0;
  const pending = (branchId) => counts.filter((r) => r.branchId === branchId).reduce((n, r) => n + r.invited, 0);
  return {
    superAdmins: isSuper(actor) ? count(null, 'SUPER_ADMIN') : null,
    branches: branches.map((b) => ({
      ...b,
      administrators: count(b.id, 'ADMINISTRATOR'),
      agents: count(b.id, 'AGENT'),
      invitationsPending: pending(b.id),
    })),
  };
}

async function findBranchOrFail(id) {
  const branch = await repo.findBranch(id);
  if (!branch) throw notFound(MSG.branchNotFound);
  return branch;
}

async function createBranch({ name, city }, actor) {
  const branch = await repo.createBranch({ name, city }).catch(onDuplicate(MSG.branchDuplicate));
  emit(Events.BRANCH_CREATED, { actor, branchId: branch.id, name });
  return branchDto(branch);
}

async function updateBranch(id, changes, actor) {
  const before = await findBranchOrFail(id);
  const updated = await repo.updateBranch(id, changes).catch(onDuplicate(MSG.branchDuplicate));
  const changed = changesFrom(before, changes);
  if (Object.keys(changed).length) emit(Events.BRANCH_UPDATED, { actor, branchId: id, changed });
  return branchDto(updated);
}

// A branch closes only when nobody active works there; its past bookings and payments stay linked to it.
async function deactivateBranch(id, actor) {
  const before = await findBranchOrFail(id);
  if (!before.active) throw conflict(MSG.branchAlreadyClosed);
  const result = await repo.deactivateBranchIfEmpty(id);
  if (result.activeStaff) {
    const n = result.activeStaff;
    throw conflict(
      `${n} active ${n === 1 ? 'person still works' : 'people still work'} at ${before.name}. Move them to another branch or deactivate them first.`,
    );
  }
  emit(Events.BRANCH_DEACTIVATED, { actor, branchId: id });
  return branchDto(result);
}

async function reactivateBranch(id, actor) {
  const before = await findBranchOrFail(id);
  if (before.active) throw conflict(MSG.branchAlreadyOpen);
  const updated = await repo.updateBranch(id, { active: true });
  emit(Events.BRANCH_REACTIVATED, { actor, branchId: id });
  return branchDto(updated);
}

// ---------- Customer records created by staff (FR-CUS-01, FR-CUS-02) ----------
// M1 owns the customer table; M7 (Customers) calls these. Agent-created customers are ACTIVE at once (the agent
// met or spoke to them) and have no password until they use the emailed link.

const CUSTOMER_SET_PASSWORD_HOURS = 72;

Object.assign(MSG, {
  customerDuplicate: 'A customer with this email already exists.',
  staffEmail: 'This email belongs to a staff account. Use the customer’s own email address.',
  customerNotFound: 'We could not find this customer. Search again.',
  customerElsewhere: 'A customer with this email already exists, but they belong to another branch (or to head office). Ask a super admin to move them to your branch.',
  whatsappPhoneChanged: 'The phone number on your account just changed. Reload the page, check the number, then choose again.',
});

// passwordHash never leaves M1: only whether the customer can log in online yet.
const customerDto = ({ passwordHash, createdByStaff, ...c }) => ({
  ...c,
  hasPassword: Boolean(passwordHash),
  createdBy: createdByStaff?.fullName ?? null,
});

// Customers belong to a branch (null: head office's). Branch staff see their own branch's customers only; a super
// admin sees every customer. The others look like they do not exist (404), as for bookings.
function seesCustomer(user, customer) {
  const scope = branchScope(user);
  return scope === null || customer.branchId === scope;
}

// A taken email: 409, with the existing customer's id so the agent's page can link to that record. A customer the
// actor cannot see gets no id: only the advice to ask head office.
async function assertEmailFree(email, exceptCustomerId, actor) {
  const found = await findAccountByEmail(email);
  if (!found || (found.kind === 'CUSTOMER' && found.account.id === exceptCustomerId)) return;
  if (found.kind === 'STAFF') throw conflict(MSG.staffEmail, { email: [MSG.staffEmail] });
  if (actor && !seesCustomer(actor, found.account)) throw conflict(MSG.customerElsewhere, { email: [MSG.customerElsewhere] });
  throw conflict(MSG.customerDuplicate, { email: [MSG.customerDuplicate], customerId: found.account.id });
}

async function sendCustomerInvitation(customer, staff) {
  const link = await issueToken(
    'SET_PASSWORD',
    { customerId: customer.id },
    CUSTOMER_SET_PASSWORD_HOURS * 60,
    '/reset-password?welcome=1',
  );
  return sendAccountEmail(
    {
      to: customer.email,
      subject: 'Your Beyond Borders account',
      text: `Hello ${customer.fullName},\n\n${staff.name} at Beyond Borders Travel created an account for you, so you can see your bookings and documents online. Choose your password here:\n${link}\n\nThe link works once and expires in ${CUSTOMER_SET_PASSWORD_HOURS} hours.\n\nBeyond Borders Travel`,
      html: `<p>Hello ${escapeHtml(customer.fullName)},</p><p>${escapeHtml(staff.name)} at Beyond Borders Travel created an account for you, so you can see your bookings and documents online.</p><p><a href="${link}">Choose my password</a></p><p>The link works once and expires in ${CUSTOMER_SET_PASSWORD_HOURS} hours.</p><p>Beyond Borders Travel</p>`,
    },
    CUSTOMER_SET_PASSWORD_HOURS * 60,
  );
}

// The new customer belongs to the agent's branch; a super admin may choose an open branch or none (head office).
async function createCustomerByStaff({ fullName, email, phone, branchId }, staff) {
  await assertEmailFree(email, undefined, staff);
  const scope = branchScope(staff);
  const home = scope !== null ? scope : branchId ? (await getOpenBranch(branchId)).id : null;
  const created = await repo
    .createCustomer({ fullName, email, phone, phoneDigits: phone.replace(/\D/g, ''), status: 'ACTIVE', createdByStaffId: staff.id, branchId: home })
    .catch(onDuplicate(MSG.customerDuplicate));
  const emailSent = await sendCustomerInvitation(created, staff);
  emit(Events.CUSTOMER_CREATED, { actor: staff, customerId: created.id });
  return { customer: customerDto(await repo.findCustomerRecord(created.id)), emailSent };
}

// Any customer, for the system (emails, documents). Staff pages use getCustomerFor().
async function getCustomer(id) {
  const c = await repo.findCustomerRecord(id);
  if (!c) throw notFound(MSG.customerNotFound);
  return customerDto(c);
}

// A customer as a staff member may see them: another branch's customer is 404.
async function getCustomerFor(user, id) {
  const c = await getCustomer(id);
  if (!seesCustomer(user, c)) throw notFound(MSG.customerNotFound);
  return c;
}

async function updateCustomer(id, changes, staff) {
  const before = await getCustomerFor(staff, id);
  if (changes.email && changes.email !== before.email) await assertEmailFree(changes.email, id, staff);
  // ENH-12: WhatsApp consent was given for the old number. A new number needs the customer's own new opt-in, so a
  // mistyped number never gets booking details. Numbers are compared as WhatsApp sees them ("+961 70..." and
  // "00961 70..." are the same; an unusable one matches nothing). The reset goes in the same write as the number, so
  // an opt-in saved meanwhile cannot survive it.
  const sameNumber = (a, b) => internationalNumber(a) !== null && internationalNumber(a) === internationalNumber(b);
  const newNumber = changes.phone !== undefined && !sameNumber(changes.phone, before.phone);
  const effective = { ...changes, ...(newNumber && { whatsappOptIn: false }) };
  const data = { ...effective, ...(changes.phone && { phoneDigits: changes.phone.replace(/\D/g, '') }) };
  const updated = await repo.updateCustomer(id, data).catch(onDuplicate(MSG.customerDuplicate));
  if (newNumber) await notifications().stopWhatsApp(id);
  emit(Events.CUSTOMER_CHANGED, { actor: staff, customerId: id, changes: changesFrom(before, effective) });
  return customerDto(updated);
}

// Head office (a super admin) moves a customer to another open branch, or to none (head office only).
async function setCustomerBranch(id, branchId, actor) {
  const before = await getCustomer(id);
  const to = branchId === null ? null : (await getOpenBranch(branchId)).id;
  if (before.branchId === to) return before;
  const updated = await repo.updateCustomer(id, { branchId: to });
  emit(Events.CUSTOMER_CHANGED, { actor, customerId: id, changes: { branchId: { from: before.branchId, to } } });
  return customerDto(updated);
}

// The customer's own branch on the profile page, and the open branches they can choose.
async function ownBranch(customerId) {
  const c = await repo.findCustomerRecord(customerId);
  if (!c) throw notFound(MSG.customerNotFound);
  return { branch: c.branch, branches: await openBranches() };
}
async function setOwnBranch(customer, branchId) {
  const before = await repo.findCustomerRecord(customer.id);
  if (!before) throw notFound(MSG.customerNotFound);
  const branch = await getOpenBranch(branchId);
  if (before.branchId !== branch.id) {
    await repo.updateCustomer(customer.id, { branchId: branch.id });
    emit(Events.CUSTOMER_CHANGED, { actor: { kind: 'CUSTOMER', id: customer.id, name: customer.name }, customerId: customer.id, changes: { branchId: { from: before.branchId, to: branch.id } } });
  }
  return ownBranch(customer.id);
}

// FR-CUS-02: "khou" finds Khoury; "+961 70 123 456" and "70123456" both find the same phone.
// An empty term lists the newest customers. branchId: only that branch's customers (undefined: all; M7 passes the
// staff member's branch, M4's booking search passes none).
async function searchCustomers(term = '', customerIds, branchId) {
  const t = term.trim();
  if (!t) return (await repo.recentCustomers(20, customerIds, branchId)).map(customerDto);
  const digits = t.replace(/\D/g, '');
  return (await repo.searchCustomers({ term: t, customerIds, branchId, digits: digits.length >= 6 ? digits : null })).map(customerDto);
}

// Map(id -> customer) for other modules' lists (booking lists show the customer's name).
async function customersByIds(ids) {
  if (!ids.length) return new Map();
  return new Map((await repo.findCustomersByIds(ids)).map((c) => [c.id, customerDto(c)]));
}

// BRN-01/02: which branches' bookings, payments and refunds a staff member sees, as one value every module's
// repository turns into its own where-clause:
//   undefined          every branch (a super admin without a filter)
//   a number           that branch, plus the online bookings of its customers (branch staff; their request can't
//                      widen it). Online bookings of a customer with no branch are head office's.
//   { only: id|null }  exactly one branch, or only online bookings (a super admin's filter: an id or 'online')
function branchFilter(user, requested) {
  const scope = branchScope(user);
  if (scope !== null) return scope;
  if (requested === 'online') return { only: null };
  return requested ? { only: Number(requested) } : undefined;
}

// The branch a new booking or expense belongs to: always the actor's own branch; head office (no branch) must
// name an open one. message: what to say when head office didn't choose.
async function branchFor(actor, requestedBranchId, message) {
  const scope = branchScope(actor);
  if (scope !== null) return scope;
  if (!requestedBranchId) throw fieldError('branchId', message);
  return (await getOpenBranch(requestedBranchId)).id;
}

// BRN-01: the branch a super admin books for must exist and be open.
async function getOpenBranch(id) {
  const branch = await repo.findBranch(id);
  if (!branch || !branch.active) throw fieldError('branchId', MSG.branchClosed);
  return branch;
}

// Cash at a branch (M5): the open branches a customer can choose, as { id, name, city }.
const openBranches = async () => (await repo.listBranches({ active: true })).map(({ id, name, city }) => ({ id, name, city }));

// The full name of an account, for the audit log (FR-ADM-01). kind: 'STAFF' | 'CUSTOMER'. Null if it is gone.
async function accountName(kind, id) {
  const account = kind === 'STAFF' ? await repo.findStaffById(id) : await repo.findCustomerById(id);
  return account?.fullName ?? null;
}

// ENH-12 (KAN-117): the customer's WhatsApp choice on the profile page. available: the site has WhatsApp on (M8).
const whatsappAvailable = () => require('../m08-notification/service').whatsappAvailable();
async function whatsappPreference(customerId) {
  const customer = await repo.findCustomerRecord(customerId);
  if (!customer) throw notFound(MSG.customerNotFound);
  return { available: whatsappAvailable(), optIn: customer.whatsappOptIn };
}
async function setWhatsappOptIn(customer, optIn) {
  const before = await repo.findCustomerRecord(customer.id);
  if (!before) throw notFound(MSG.customerNotFound);
  // The consent is for the number the customer saw: saved only while that number is still the one on the account
  // (one conditional write), so a number changed by staff in between never inherits it.
  if (!(await repo.setWhatsappOptInForPhone(customer.id, before.phone, optIn))) throw conflict(MSG.whatsappPhoneChanged);
  if (!optIn) await notifications().stopWhatsApp(customer.id); // its messages not sent yet stop too
  if (before.whatsappOptIn !== optIn) {
    emit(Events.CUSTOMER_CHANGED, { actor: { kind: 'CUSTOMER', id: customer.id, name: customer.name }, customerId: customer.id, changes: { whatsappOptIn: { from: before.whatsappOptIn, to: optIn } } });
  }
  return { available: whatsappAvailable(), optIn };
}

// ENH-12, for M8 just before a WhatsApp message goes out: the customer's consent and phone number as they are now, so
// an opt-out or a new number counts even for a message queued earlier. A deactivated or deleted account has none.
async function whatsappContact(customerId) {
  const c = await repo.findCustomerRecord(customerId);
  return c ? { optIn: c.status !== 'DEACTIVATED' && c.whatsappOptIn, phone: c.phone } : null;
}

module.exports = {
  whatsappPreference,
  setWhatsappOptIn,
  whatsappContact,
  issuePaymentLinkToken,
  findPaymentLinkToken,
  extendPaymentLinkTokens,
  usePaymentLinkTokens,
  staffNamesByIds: repo.staffNamesByIds,
  // Map(branchId -> name), for M5's Payments page (the counter that took the cash).
  branchNamesByIds: async (ids) => new Map(ids.length ? (await repo.branchNamesByIds(ids)).map((b) => [b.id, b.name]) : []),
  reportRecipients: repo.reportRecipients,
  findManageableStaff,
  branchFilter,
  branchFor,
  getOpenBranch,
  openBranches,
  accountName,
  createCustomerByStaff,
  getCustomer,
  getCustomerFor,
  seesCustomer,
  setCustomerBranch,
  ownBranch,
  setOwnBranch,
  updateCustomer,
  searchCustomers,
  customersByIds,
  register,
  updateLanguage,
  confirmEmail,
  resendConfirmation,
  login,
  getSessionUser,
  requestPasswordReset,
  resetPassword,
  listStaff,
  createStaff,
  updateStaff,
  deactivateStaff,
  resendStaffInvitation,
  setStaffPassword,
  branchScope,
  listBranches,
  createBranch,
  updateBranch,
  deactivateBranch,
  reactivateBranch,
  branchTeams,
  MSG,
};

