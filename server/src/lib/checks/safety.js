// Safety checks on the configuration (no database). Run: npm run check:safety
//
// Reports every problem at once, with what to do about it. Secret values are never printed: only the
// name of the setting and what is wrong with it.
//
// Levels: 'error' must be fixed before going live (the command exits with code 1);
//         'warning' works, but is probably not what you want.
const { envSchema } = require('../../config/envSchema');

// Values that appear in this repository (tests, CI, e2e, examples). Never acceptable in production.
const PLACEHOLDER_SECRET = /test-secret|ci-only|e2e-only|change[-_ ]?me|not[-_ ]used|example|placeholder/i;
const LOCAL_HOST = /@(localhost|127\.0\.0\.1|\[::1\]|db|postgres)(:\d+)?\//i;

function validTimeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

// vars: an object like process.env. Returns [{ id, level, ok, title, hint }].
function runSafetyChecks(vars = process.env) {
  const results = [];
  const add = (id, level, ok, title, hint) => results.push({ id, level, ok: Boolean(ok), title, hint: ok ? null : hint });

  const parsed = envSchema.safeParse(vars);
  const fieldErrors = parsed.success ? {} : parsed.error.flatten().fieldErrors;
  add(
    'env-valid',
    'error',
    parsed.success,
    'Every setting has a valid value',
    `Fix these settings: ${Object.entries(fieldErrors)
      .map(([k, msgs]) => `${k} (${msgs.join('; ')})`)
      .join(', ')}.`,
  );
  if (!parsed.success) return results; // the checks below need valid values

  const env = parsed.data;
  const prod = env.NODE_ENV === 'production';
  const hasKey = Boolean(env.STRIPE_SECRET_KEY);
  const hasHook = Boolean(env.STRIPE_WEBHOOK_SECRET);

  add('time-zone', 'error', validTimeZone(env.TIME_ZONE), 'TIME_ZONE is a real time zone', 'Use an IANA name such as Asia/Beirut.');

  add(
    'stripe-pair',
    'error',
    hasKey === hasHook,
    'Stripe keys are set together',
    hasKey
      ? 'STRIPE_SECRET_KEY is set but STRIPE_WEBHOOK_SECRET is not: customers would pay, but bookings would never be confirmed. Add the webhook secret.'
      : 'STRIPE_WEBHOOK_SECRET is set but STRIPE_SECRET_KEY is not: card checkout cannot start. Add the secret key or remove both.',
  );

  add(
    'stripe-mode',
    'warning',
    !hasKey || (prod ? !env.STRIPE_SECRET_KEY.startsWith('sk_test_') : !env.STRIPE_SECRET_KEY.startsWith('sk_live_')),
    'Stripe test keys outside production, live keys only in production',
    prod ? 'Production uses a Stripe TEST key: no real money is taken. Switch to the live key when the agency is ready.' : 'A Stripe LIVE key is used outside production: real cards would be charged. Use a test key.',
  );

  add(
    'smtp-login',
    'error',
    Boolean(env.SMTP_USER) === Boolean(env.SMTP_PASS),
    'The mail login is set together',
    env.SMTP_USER
      ? 'SMTP_USER is set but SMTP_PASS is not: the mail server will refuse every email. Add the password (for Brevo, the SMTP key).'
      : 'SMTP_PASS is set but SMTP_USER is not: the password is never used. Add the login or remove both.',
  );

  add(
    'mail-relay-pair',
    'error',
    Boolean(env.MAIL_RELAY_URL) === Boolean(env.MAIL_RELAY_SECRET),
    'The Gmail relay link and secret are set together',
    env.MAIL_RELAY_URL
      ? 'MAIL_RELAY_URL is set but MAIL_RELAY_SECRET is not: the relay refuses every email. Add the SECRET from the script.'
      : 'MAIL_RELAY_SECRET is set but MAIL_RELAY_URL is not: emails still go through SMTP. Add the web app link or remove both.',
  );

  const sameChar = /^(.)\1+$/.test(env.ENCRYPTION_KEY);
  add(
    'encryption-key',
    prod ? 'error' : 'warning',
    !sameChar,
    'ENCRYPTION_KEY is a random key, not a placeholder',
    'The passport encryption key is one repeated character (a test value). Generate one with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))". Changing the key makes existing passport numbers unreadable: do it before any real data exists.',
  );

  if (prod) {
    add('sentry', 'warning', Boolean(vars.SENTRY_DSN), 'Production error tracking is configured', 'Set SENTRY_DSN to enable private error reporting.');
    add('turnstile', 'warning', Boolean(vars.TURNSTILE_SECRET_KEY && vars.VITE_TURNSTILE_SITE_KEY), 'Account forms have bot protection', 'Set the Turnstile site key during the build and the secret on the server.');
    add('clock-control', 'error', !env.ALLOW_CLOCK_CONTROL, 'The staging clock is locked in production', 'Set ALLOW_CLOCK_CONTROL=false.');
    add(
      'session-secret',
      'error',
      !PLACEHOLDER_SECRET.test(env.SESSION_SECRET) && new Set(env.SESSION_SECRET).size >= 10,
      'SESSION_SECRET is a real random secret',
      'SESSION_SECRET looks like a placeholder. Use a long random value (Render can generate one).',
    );
    add('client-https', 'error', env.CLIENT_URL.startsWith('https://'), 'CLIENT_URL uses HTTPS', 'Set CLIENT_URL to the https:// address of the site (NFR-SEC-01).');
    add(
      'database-ssl',
      'error',
      LOCAL_HOST.test(env.DATABASE_URL) || /[?&]sslmode=(require|verify-ca|verify-full)\b/.test(env.DATABASE_URL),
      'The database connection is encrypted',
      'Add ?sslmode=require to DATABASE_URL so passwords and passport data never cross the internet in clear.',
    );
    add('database-remote', 'warning', !LOCAL_HOST.test(env.DATABASE_URL), 'Production uses the hosted database', 'DATABASE_URL points to a local database in production.');
    // The Gmail relay or a real SMTP server: either one delivers.
    const canEmail = Boolean(env.MAIL_RELAY_URL) || env.SMTP_HOST !== 'localhost';
    add(
      'smtp',
      'warning',
      canEmail,
      'Emails go to a real mail server',
      'No email account is connected (SMTP_HOST is localhost and MAIL_RELAY_URL is not set): confirmation and password emails will not reach anyone. See docs/operations/email.md.',
    );
    add(
      'confirmation-email',
      'error',
      !env.REQUIRE_EMAIL_CONFIRMATION || canEmail,
      'New customers can get their confirmation email',
      'New customers can never log in: they must confirm their email, but no email account is connected. Connect one (docs/operations/email.md), or set REQUIRE_EMAIL_CONFIRMATION=false until then.',
    );
    add(
      'confirmation-on',
      'warning',
      env.REQUIRE_EMAIL_CONFIRMATION,
      'New customers confirm their email address',
      'REQUIRE_EMAIL_CONFIRMATION=false: anyone can sign up with an email address that is not theirs. Set it back to true once emails arrive.',
    );
    add(
      'whatsapp-keys',
      'warning',
      !env.WHATSAPP_ENABLED || Boolean(env.WHATSAPP_TOKEN && env.WHATSAPP_PHONE_NUMBER_ID),
      'WhatsApp, when switched on, has its keys',
      'WHATSAPP_ENABLED=true but WHATSAPP_TOKEN or WHATSAPP_PHONE_NUMBER_ID is missing: no WhatsApp message is sent. See docs/operations/whatsapp.md (KAN-117).',
    );
    add(
      'two-step-admins',
      'warning',
      env.REQUIRE_TWO_STEP_FOR_ADMINS,
      'Administrators give an authenticator code after their password',
      'REQUIRE_TWO_STEP_FOR_ADMINS=false: a stolen administrator password is enough to get in. Set it to true once every administrator can enrol an authenticator (KAN-122).',
    );
    add(
      'mail-from',
      'warning',
      // Through the relay only the name is used: Gmail always sends from its own address.
      Boolean(env.MAIL_RELAY_URL) || !/@[^\s>]+\.test\b/i.test(env.MAIL_FROM),
      'Emails come from a real address',
      'MAIL_FROM is a .test address, which no mail provider accepts. Use the sender address verified with the provider, for example: Beyond Borders <you@gmail.com>.',
    );
    add('stripe-on', 'warning', hasKey, 'Card payments are switched on', 'No Stripe keys: customers can only pay at the office.');
  }

  return results;
}

module.exports = { runSafetyChecks, PLACEHOLDER_SECRET };
