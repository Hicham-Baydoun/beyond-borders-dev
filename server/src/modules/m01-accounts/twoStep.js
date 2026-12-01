const crypto = require('node:crypto');
const qr = require('qrcode-generator');
const prisma = require('../../lib/prisma');
const clock = require('../../lib/clock');
const { encrypt, decrypt, hashToken } = require('../../lib/crypto');
const { Events, emit } = require('../../lib/eventBus');
const { unauthorized, locked, conflict } = require('../../lib/errors');
const { base32, matchStep } = require('./totp');

const required = staff => staff && (staff.role === 'SUPER_ADMIN' || staff.role === 'ADMINISTRATOR' || staff.mfaRequired || Boolean(staff.mfaSecret));
const expired = () => unauthorized('This sign-in expired. Enter your password again.');

async function begin(id) {
  const staff = await prisma.staffUser.findUnique({ where: { id } });
  if (!required(staff)) return null;
  const now = clock.now();
  if (staff.lockedUntil > now) throw locked('Your account is locked. Try again after 15 minutes.');
  const pending = { id, version: staff.mfaVersion, at: now.getTime() };
  if (staff.mfaSecret) return { pending, challenge: { setup: false } };
  const seed = crypto.randomBytes(20);
  pending.seed = encrypt(seed.toString('hex'));
  const secret = base32(seed);
  const uri = 'otpauth://totp/' + encodeURIComponent('Beyond Borders:' + staff.email) + '?issuer=Beyond%20Borders&secret=' + secret;
  const image = qr(0, 'M');
  image.addData(uri);
  image.make();
  return { pending, challenge: { setup: true, secret, qr: image.createDataURL(4, 12) } };
}

async function verify(pending, input) {
  const now = clock.now();
  if (!pending || now.getTime() - pending.at > 300000) throw expired();
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM staff_user WHERE id = ${pending.id} FOR UPDATE`;
    const staff = await tx.staffUser.findUnique({ where: { id: pending.id } });
    if (!staff || staff.status !== 'ACTIVE' || staff.mfaVersion !== pending.version || (staff.sessionsRevokedAt && +staff.sessionsRevokedAt >= pending.at)) throw expired();
    if (staff.lockedUntil > now) throw locked('Your account is locked. Try again after 15 minutes.');
    if (Boolean(pending.seed) === Boolean(staff.mfaSecret)) throw expired();
    const key = Buffer.from(decrypt(pending.seed || staff.mfaSecret), 'hex');
    const code = input.trim().toUpperCase();
    const step = matchStep(key, code, now, staff.mfaLastStep ?? -1);
    const hash = hashToken(code);
    const recovery = !pending.seed && staff.mfaRecovery.includes(hash);
    if (step === null && !recovery) {
      const failures = (staff.lockedUntil && staff.lockedUntil <= now ? 0 : staff.mfaFailures) + 1;
      const until = failures >= 5 ? new Date(+now + 900000) : null;
      await tx.staffUser.update({ where: { id: staff.id }, data: { mfaFailures: failures, lockedUntil: until } });
      return { failed: true, until };
    }
    const codes = pending.seed ? Array.from({ length: 10 }, () => crypto.randomBytes(10).toString('hex').toUpperCase()) : [];
    await tx.staffUser.update({ where: { id: staff.id }, data: {
      mfaFailures: 0, lockedUntil: null, ...(step !== null && { mfaLastStep: step }),
      ...(pending.seed && { mfaSecret: pending.seed, mfaRecovery: codes.map(hashToken) }),
      ...(recovery && { mfaRecovery: staff.mfaRecovery.filter(h => h !== hash) }),
    } });
    return { codes };
  });
  if (result.until) {
    emit(Events.ACCOUNT_LOCKED, { kind: 'STAFF', id: pending.id, lockedUntil: result.until });
    throw locked('Your account is locked for 15 minutes. Try again later.');
  }
  if (result.failed) throw unauthorized('That code was not accepted. Use a current code or an unused recovery code.');
  return result.codes;
}
async function change(id, actor, reset, enabled) {
  const accounts = require('./service');
  const staff = await accounts.findManageableStaff(id, actor);
  if (!reset && staff.role !== 'AGENT') throw conflict('Administrators always require two-step sign-in.');
  await prisma.staffUser.update({ where: { id }, data: { sessionsRevokedAt: clock.now(), mfaVersion: { increment: 1 },
    ...(reset ? { mfaSecret: null, mfaRecovery: [], mfaFailures: 0, mfaLastStep: null, lockedUntil: null, mfaRequired: true } : { mfaRequired: enabled }) } });
  emit(Events.STAFF_UPDATED, { actor, staffId: id, action: reset ? 'two_step_reset' : 'two_step_policy_changed' });
}
module.exports = { begin, verify, required, change };
