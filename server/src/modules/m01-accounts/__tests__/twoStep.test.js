// KAN-122 (ENH-17): two-step sign-in for staff with an authenticator app (TOTP, RFC 6238) and recovery codes.
const request = require('supertest');
const env = require('../../../config/env');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { createApp } = require('../../../app');
const { fixtures } = require('../../../../tests/fixtures');
const { token } = require('../totp');

const app = createApp();
const f = fixtures('twostep122');
const LOGIN = '/api/v1/auth/login';
const CODE = '/api/v1/auth/two-step';

// The key behind the base32 secret shown at setup, and the authenticator's code for a step (30 s each).
const keyOf = (secret) => {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret].map((c) => alphabet.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from(bits.match(/.{8}/g).map((b) => parseInt(b, 2)));
};
const stepNow = () => Math.floor(clock.now().getTime() / 30000);
const codeAt = (key, step = stepNow()) => token(key, step);

async function signIn(account) {
  const agent = request.agent(app);
  const res = await agent.post(LOGIN).send({ email: account.email, password: f.PW }).expect(200);
  return { agent, res };
}

// Sets up the authenticator at the first sign-in; returns the key and the recovery codes.
async function enrol(account) {
  const { agent, res } = await signIn(account);
  expect(res.body.challenge).toMatchObject({ setup: true });
  const key = keyOf(res.body.challenge.secret);
  const done = await agent.post(CODE).send({ code: codeAt(key) }).expect(200);
  return { agent, key, recoveryCodes: done.body.recoveryCodes };
}

beforeAll(() => {
  env.REQUIRE_TWO_STEP_FOR_ADMINS = true;
});
afterEach(() => clock.reset());
afterAll(async () => {
  env.REQUIRE_TWO_STEP_FOR_ADMINS = false;
  await f.cleanup();
  await prisma.$disconnect();
});

test('a super admin sets up the authenticator at the first sign-in and reaches nothing before the code', async () => {
  const head = await f.staff('SUPER_ADMIN');
  const { agent, res } = await signIn(head);
  expect(res.body.user).toBeUndefined();
  expect(res.body.challenge).toMatchObject({ setup: true });
  expect(res.body.challenge.qr).toMatch(/^data:image\/gif;base64,/);
  await agent.get('/api/v1/auth/me').expect(401);
  await agent.get('/api/v1/staff').expect(401);

  const key = keyOf(res.body.challenge.secret);
  const done = await agent.post(CODE).send({ code: codeAt(key) }).expect(200);
  expect(done.body.user.role).toBe('SUPER_ADMIN');
  expect(done.body.recoveryCodes).toHaveLength(10);
  await agent.get('/api/v1/staff').expect(200);
  // The secret is kept encrypted, the recovery codes hashed.
  const row = await prisma.staffUser.findUnique({ where: { id: head.id } });
  expect(row.mfaSecret).not.toContain(res.body.challenge.secret);
  expect(row.mfaRecovery).toHaveLength(10);
  expect(row.mfaRecovery).not.toContain(done.body.recoveryCodes[0]);
});

test('a code from 2 minutes ago is refused, and a code cannot be used twice', async () => {
  const admin = await f.staff('ADMINISTRATOR');
  const { key } = await enrol(admin);

  const again = await signIn(admin);
  expect(again.res.body.challenge).toEqual({ setup: false });
  const old = await again.agent.post(CODE).send({ code: codeAt(key, stepNow() - 4) });
  expect(old.status).toBe(401);
  // The next 30-second step: the code used at setup is spent.
  clock.setNow(new Date(clock.now().getTime() + 30000));
  const code = codeAt(key);
  await again.agent.post(CODE).send({ code }).expect(200);

  const replay = await signIn(admin);
  await replay.agent.post(CODE).send({ code }).expect(401);
});

test('each recovery code works once', async () => {
  const admin = await f.staff('ADMINISTRATOR');
  const { recoveryCodes } = await enrol(admin);
  const first = await signIn(admin);
  await first.agent.post(CODE).send({ code: recoveryCodes[0] }).expect(200);
  const second = await signIn(admin);
  await second.agent.post(CODE).send({ code: recoveryCodes[0] }).expect(401);
  await second.agent.post(CODE).send({ code: recoveryCodes[1].toLowerCase() }).expect(200); // typed in lower case
});

test('5 wrong codes lock the account, as 5 wrong passwords do', async () => {
  const admin = await f.staff('ADMINISTRATOR');
  const { key } = await enrol(admin);
  const { agent } = await signIn(admin);
  for (let i = 1; i <= 4; i += 1) await agent.post(CODE).send({ code: '000000' }).expect(401);
  await agent.post(CODE).send({ code: '000000' }).expect(423);
  clock.setNow(new Date(clock.now().getTime() + 30000));
  await agent.post(CODE).send({ code: codeAt(key) }).expect(423);
});

test('once the lock is over, the count starts again: one wrong code does not lock the account at once', async () => {
  const admin = await f.staff('ADMINISTRATOR');
  const { key } = await enrol(admin);
  const { agent } = await signIn(admin);
  for (let i = 1; i <= 4; i += 1) await agent.post(CODE).send({ code: '000000' }).expect(401);
  await agent.post(CODE).send({ code: '000000' }).expect(423);

  clock.setNow(new Date(clock.now().getTime() + 16 * 60000)); // the 15-minute lock has run out
  const later = await signIn(admin); // the correct password clears the old lock, not the count of wrong codes
  await later.agent.post(CODE).send({ code: '000000' }).expect(401);
  await later.agent.post(CODE).send({ code: codeAt(key) }).expect(200);
});

// Two pending sign-ins send the same code together: the row lock in verify lets exactly one through.
test('a recovery code sent by two sign-ins at the same moment works only once', async () => {
  const admin = await f.staff('ADMINISTRATOR');
  const { recoveryCodes } = await enrol(admin);
  const both = await Promise.all([signIn(admin), signIn(admin)]);
  const answers = await Promise.all(both.map(({ agent }) => agent.post(CODE).send({ code: recoveryCodes[0] })));
  expect(answers.map((r) => r.status).sort()).toEqual([200, 401]);
});

test('an authenticator code sent by two sign-ins at the same moment works only once', async () => {
  const admin = await f.staff('ADMINISTRATOR');
  const { key } = await enrol(admin);
  clock.setNow(new Date(clock.now().getTime() + 30000)); // the next step: the code used at setup is spent
  const both = await Promise.all([signIn(admin), signIn(admin)]);
  const code = codeAt(key);
  const answers = await Promise.all(both.map(({ agent }) => agent.post(CODE).send({ code })));
  expect(answers.map((r) => r.status).sort()).toEqual([200, 401]);
});

test('a super admin resets a lost authenticator: the staff member sets it up again at the next sign-in', async () => {
  const admin = await f.staff('ADMINISTRATOR');
  await enrol(admin);
  const head = await f.staff('SUPER_ADMIN');
  const asHead = (await enrol(head)).agent;
  await asHead.post(`/api/v1/staff/${admin.id}/two-step/reset`).expect(204);
  const { res } = await signIn(admin);
  expect(res.body.challenge).toMatchObject({ setup: true });
});

test('customers are never asked for a code', async () => {
  const customer = await f.customer();
  const { res } = await signIn(customer);
  expect(res.body.user).toMatchObject({ role: 'CUSTOMER' });
  expect(res.body.challenge).toBeUndefined();
});

test('with REQUIRE_TWO_STEP_FOR_ADMINS off, administrators who never enrolled sign in with the password only', async () => {
  env.REQUIRE_TWO_STEP_FOR_ADMINS = false;
  try {
    const admin = await f.staff('ADMINISTRATOR');
    const { agent, res } = await signIn(admin);
    expect(res.body.user).toMatchObject({ role: 'ADMINISTRATOR' });
    await agent.get('/api/v1/auth/me').expect(200);
    // Someone who enrolled keeps being asked, whatever the setting.
    env.REQUIRE_TWO_STEP_FOR_ADMINS = true;
    const enrolled = await f.staff('ADMINISTRATOR');
    await enrol(enrolled);
    env.REQUIRE_TWO_STEP_FOR_ADMINS = false;
    expect((await signIn(enrolled)).res.body.challenge).toEqual({ setup: false });
  } finally {
    env.REQUIRE_TWO_STEP_FOR_ADMINS = true;
  }
});
