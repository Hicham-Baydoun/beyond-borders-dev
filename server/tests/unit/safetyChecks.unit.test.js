// Safety checks on the configuration (lib/checks/safety.js). No database.
const crypto = require('crypto');
const { runSafetyChecks } = require('../../src/lib/checks/safety');

const randomHex = () => crypto.randomBytes(32).toString('hex');
const randomSecret = () => crypto.randomBytes(32).toString('base64url');

// A production configuration that passes every check.
const goodProd = () => ({
  NODE_ENV: 'production',
  DATABASE_URL: 'postgresql://app:pw@ep-cool-name.eu-west-2.aws.neon.tech/neondb?sslmode=require',
  SESSION_SECRET: randomSecret(),
  ENCRYPTION_KEY: randomHex(),
  CLIENT_URL: 'https://bbtravel.example',
  SMTP_HOST: 'smtp.example.com',
  SMTP_USER: 'login@smtp.example.com',
  SMTP_PASS: randomSecret(),
  MAIL_FROM: 'Beyond Borders <bookings@bbtravel.example>',
  ALLOW_CLOCK_CONTROL: 'false',
  STRIPE_SECRET_KEY: 'sk_live_abc',
  STRIPE_WEBHOOK_SECRET: 'whsec_abc',
  // KAN-125 error tracking and KAN-123 bot protection. Made at run time: fixed sample keys look like leaked secrets
  // to the secret scanner (gitleaks).
  SENTRY_DSN: `https://${randomHex().slice(0, 32)}@o1.ingest.sentry.io/1`,
  TURNSTILE_SECRET_KEY: randomSecret(),
  VITE_TURNSTILE_SITE_KEY: randomSecret(),
  REQUIRE_TWO_STEP_FOR_ADMINS: 'true', // KAN-122
});

const failed = (vars) => runSafetyChecks(vars).filter((r) => !r.ok).map((r) => `${r.level}:${r.id}`);

test('a good production configuration passes everything', () => {
  expect(failed(goodProd())).toEqual([]);
});

test('the development defaults pass, with only the placeholder-key warning', () => {
  expect(failed({ DATABASE_URL: 'postgresql://bbtms:bbtms@localhost:5432/bbtms', SESSION_SECRET: 'x'.repeat(40), ENCRYPTION_KEY: '0'.repeat(64) })).toEqual([
    'warning:encryption-key',
  ]);
});

test('invalid settings are all listed by name, values are never shown', () => {
  const secret = 'short';
  const results = runSafetyChecks({ ...goodProd(), SESSION_SECRET: secret, ENCRYPTION_KEY: 'xyz', PORT: '0' });
  expect(results).toHaveLength(1);
  expect(results[0]).toMatchObject({ id: 'env-valid', level: 'error', ok: false });
  for (const name of ['SESSION_SECRET', 'ENCRYPTION_KEY', 'PORT']) expect(results[0].hint).toContain(name);
  expect(results[0].hint).not.toContain(`${secret} `);
});

test('a missing DATABASE_URL is reported', () => {
  const vars = goodProd();
  delete vars.DATABASE_URL;
  expect(failed(vars)).toEqual(['error:env-valid']);
});

test('Stripe: one key without the other is an error, in any environment', () => {
  expect(failed({ ...goodProd(), STRIPE_WEBHOOK_SECRET: '' })).toContain('error:stripe-pair');
  expect(failed({ ...goodProd(), STRIPE_SECRET_KEY: '' })).toContain('error:stripe-pair');
  const dev = { DATABASE_URL: 'postgresql://localhost/x', SESSION_SECRET: randomSecret(), ENCRYPTION_KEY: randomHex(), STRIPE_SECRET_KEY: 'sk_test_1' };
  expect(failed(dev)).toEqual(['error:stripe-pair']);
});

test('Stripe: a test key in production or a live key outside it is a warning', () => {
  expect(failed({ ...goodProd(), STRIPE_SECRET_KEY: 'sk_test_abc' })).toEqual(['warning:stripe-mode']);
  const dev = { DATABASE_URL: 'postgresql://localhost/x', SESSION_SECRET: randomSecret(), ENCRYPTION_KEY: randomHex(), STRIPE_SECRET_KEY: 'sk_live_1', STRIPE_WEBHOOK_SECRET: 'whsec_1' };
  expect(failed(dev)).toEqual(['warning:stripe-mode']);
});

test('production: clock control, placeholder secrets, plain HTTP and an unencrypted database are errors', () => {
  expect(failed({ ...goodProd(), ALLOW_CLOCK_CONTROL: 'true' })).toEqual(['error:clock-control']);
  expect(failed({ ...goodProd(), SESSION_SECRET: 'ci-only-session-secret-not-used-anywhere-else' })).toEqual(['error:session-secret']);
  expect(failed({ ...goodProd(), SESSION_SECRET: 'a'.repeat(40) })).toEqual(['error:session-secret']);
  expect(failed({ ...goodProd(), CLIENT_URL: 'http://bbtravel.example' })).toEqual(['error:client-https']);
  expect(failed({ ...goodProd(), DATABASE_URL: 'postgresql://app:pw@db.example.com/neondb' })).toEqual(['error:database-ssl']);
  expect(failed({ ...goodProd(), DATABASE_URL: 'postgresql://app:pw@db.example.com/neondb?sslmode=disable' })).toEqual(['error:database-ssl']);
  expect(failed({ ...goodProd(), ENCRYPTION_KEY: '0'.repeat(64) })).toEqual(['error:encryption-key']);
});

test('production: a local database, localhost mail and no Stripe are warnings', () => {
  expect(failed({ ...goodProd(), DATABASE_URL: 'postgresql://app:pw@localhost:5432/bbtms' })).toEqual(['warning:database-remote']);
  expect(failed({ ...goodProd(), SMTP_HOST: 'localhost', REQUIRE_EMAIL_CONFIRMATION: 'false' })).toEqual(['warning:smtp', 'warning:confirmation-on']);
  expect(failed({ ...goodProd(), STRIPE_SECRET_KEY: '', STRIPE_WEBHOOK_SECRET: '' })).toEqual(['warning:stripe-on']);
});

test('production: email confirmation without a mail provider is an error (nobody could log in); turned off, a warning', () => {
  expect(failed({ ...goodProd(), SMTP_HOST: 'localhost' })).toEqual(['warning:smtp', 'error:confirmation-email']);
  expect(failed({ ...goodProd(), REQUIRE_EMAIL_CONFIRMATION: 'false' })).toEqual(['warning:confirmation-on']);
  expect(failed({ ...goodProd(), REQUIRE_EMAIL_CONFIRMATION: 'no' })).toEqual(['error:env-valid']);
});

test('mail login: a user without a password (or the reverse) is an error, in any environment', () => {
  expect(failed({ ...goodProd(), SMTP_PASS: '' })).toEqual(['error:smtp-login']);
  expect(failed({ ...goodProd(), SMTP_USER: '' })).toEqual(['error:smtp-login']);
  const dev = { DATABASE_URL: 'postgresql://localhost/x', SESSION_SECRET: randomSecret(), ENCRYPTION_KEY: randomHex(), SMTP_USER: 'me' };
  expect(failed(dev)).toEqual(['error:smtp-login']);
});

test('production: the example .test sender is a warning (providers only send from a verified address)', () => {
  expect(failed({ ...goodProd(), MAIL_FROM: 'Beyond Borders <no-reply@bbtravel.test>' })).toEqual(['warning:mail-from']);
  const vars = goodProd();
  delete vars.MAIL_FROM; // the default is the .test address
  expect(failed(vars)).toEqual(['warning:mail-from']);
});

test('Gmail relay: the link and the secret go together, in any environment', () => {
  expect(failed({ ...goodProd(), MAIL_RELAY_URL: 'https://script.google.com/macros/s/abc/exec' })).toEqual(['error:mail-relay-pair']);
  expect(failed({ ...goodProd(), MAIL_RELAY_SECRET: randomSecret() })).toEqual(['error:mail-relay-pair']);
  // Only an Apps Script web app link: the secret and the emails never go to another site.
  for (const url of ['http://script.google.com/macros/s/abc/exec', 'https://example.com/macros/s/abc/exec', 'https://script.google.com/macros/s/abc/dev']) {
    expect(failed({ ...goodProd(), MAIL_RELAY_URL: url, MAIL_RELAY_SECRET: randomSecret() })).toEqual(['error:env-valid']);
  }
  const workspace = 'https://script.google.com/a/macros/bbtravel.example/s/abc/exec'; // a Google Workspace account
  expect(failed({ ...goodProd(), MAIL_RELAY_URL: workspace, MAIL_RELAY_SECRET: randomSecret() })).toEqual([]);
});

test('production: the Gmail relay counts as an email account, and its sender address is not checked', () => {
  const vars = {
    ...goodProd(),
    SMTP_HOST: 'localhost',
    MAIL_FROM: 'Beyond Borders <no-reply@bbtravel.test>',
    MAIL_RELAY_URL: 'https://script.google.com/macros/s/abc/exec',
    MAIL_RELAY_SECRET: randomSecret(),
  };
  delete vars.SMTP_USER;
  delete vars.SMTP_PASS;
  expect(failed(vars)).toEqual([]);
});

test("production without CLIENT_URL uses Render's own address for links; with neither it is an error", () => {
  const vars = goodProd();
  delete vars.CLIENT_URL;
  expect(failed({ ...vars, RENDER_EXTERNAL_URL: 'https://beyond-borders.onrender.com' })).toEqual([]);
  expect(failed(vars)).toEqual(['error:client-https']); // the development address would be emailed
  expect(failed({ ...goodProd(), RENDER_EXTERNAL_URL: 'http://ignored.example' })).toEqual([]); // CLIENT_URL wins
});

test('production: WhatsApp switched on without its keys is a warning (KAN-117)', () => {
  expect(failed({ ...goodProd(), WHATSAPP_ENABLED: 'true' })).toEqual(['warning:whatsapp-keys']);
  expect(failed({ ...goodProd(), WHATSAPP_ENABLED: 'true', WHATSAPP_TOKEN: randomSecret(), WHATSAPP_PHONE_NUMBER_ID: '1234567890' })).toEqual([]);
  expect(failed({ ...goodProd(), WHATSAPP_PHONE_NUMBER_ID: 'not-a-number' })).toEqual(['error:env-valid']);
});

test('an unknown time zone is an error', () => {
  expect(failed({ ...goodProd(), TIME_ZONE: 'Asia/Atlantis' })).toEqual(['error:time-zone']);
  expect(failed({ ...goodProd(), TIME_ZONE: 'Europe/Paris' })).toEqual([]);
});

test('every failed check says what to do; passed checks carry no hint', () => {
  for (const r of runSafetyChecks({ ...goodProd(), CLIENT_URL: 'http://x', SMTP_HOST: 'localhost' })) {
    if (r.ok) expect(r.hint).toBeNull();
    else expect(r.hint.length).toBeGreaterThan(20);
  }
});
