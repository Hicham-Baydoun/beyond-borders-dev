// The environment variable rules, shared by config/env.js (which stops the server on a bad value) and the
// safety check (lib/checks/safety.js, which reports every problem instead of stopping at the first).
const { z } = require('zod');
const { AGENCY_TIME_ZONE } = require('@bb/shared');

// An empty line in .env (KEY=) means 'not set'.
const blankIsUnset = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema);

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  // Default only when unset; a blank or bad value fails at startup instead of becoming port 0.
  PORT: z
    .string()
    .regex(/^\d+$/, 'must be a whole number')
    .transform(Number)
    .pipe(z.number().int().min(1).max(65535))
    .default('4000'),
  DATABASE_URL: z.string().min(1),
  SESSION_SECRET: z.string().min(32),
  ENCRYPTION_KEY: z.string().regex(/^[0-9a-fA-F]{64}$/, 'must be 64 hex characters'),
  SMTP_HOST: z.string().default('localhost'),
  SMTP_PORT: z.coerce.number().default(1025),
  // The mail provider's login. Mailpit (development) needs none; every real provider does.
  SMTP_USER: blankIsUnset(z.string().optional()),
  SMTP_PASS: blankIsUnset(z.string().optional()),
  MAIL_DAILY_LIMIT: z.coerce.number().int().positive().default(300),
  MAIL_FROM: z.string().default('Beyond Borders <no-reply@bbtravel.test>'),
  // The Gmail relay (docs/operations/email.md): a Google Apps Script web app that sends from the agency's Gmail over
  // HTTPS, for Render's free plan, which blocks the mail ports. Used instead of SMTP when set.
  // Only an Apps Script web app link, so the secret and the emails can never be sent to another site by mistake.
  MAIL_RELAY_URL: blankIsUnset(
    z
      .string()
      .regex(/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+|macros)\/s\/[\w-]+\/exec$/, 'must be the Apps Script web app link (https://script.google.com/macros/s/.../exec)')
      .optional(),
  ),
  MAIL_RELAY_SECRET: blankIsUnset(z.string().min(16, 'must be at least 16 characters').optional()),
  // The site's address, for every link the site sends: account and booking emails, Stripe's return pages.
  // Unset: Render's own address (RENDER_EXTERNAL_URL, set by Render on every web service), else the Vite dev server.
  CLIENT_URL: blankIsUnset(z.string().optional()),
  RENDER_EXTERNAL_URL: blankIsUnset(z.string().optional()),
  // The agency's local time, for rules like 'maintenance only between 00:00 and 06:00' (NFR-AVA-01).
  TIME_ZONE: z.string().default(AGENCY_TIME_ZONE),
  ALLOW_CLOCK_CONTROL: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  // FR-ACC-02: new customers confirm their email before they can log in. 'false' only while the site has no mail
  // provider (docs/operations/email.md): new accounts are then active at once.
  REQUIRE_EMAIL_CONFIRMATION: z.enum(['true', 'false']).default('true').transform((v) => v === 'true'),
  // ENH-12 (KAN-117): WhatsApp messages through Meta's WhatsApp Cloud API (docs/operations/whatsapp.md). Off unless
  // switched on with both keys; customers also opt in one by one.
  WHATSAPP_ENABLED: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  WHATSAPP_TOKEN: blankIsUnset(z.string().optional()),
  WHATSAPP_PHONE_NUMBER_ID: blankIsUnset(z.string().regex(/^\d+$/, 'must be the numeric phone number ID from Meta').optional()),
  WHATSAPP_TEMPLATE_LANGUAGE: z.string().default('en'),
  // KAN-122: super admins and administrators must give an authenticator code after their password. 'false' until every
  // administrator can enrol a phone (shared test accounts cannot); staff already enrolled are always asked.
  REQUIRE_TWO_STEP_FOR_ADMINS: z.enum(['true', 'false']).default('false').transform((v) => v === 'true'),
  // Stripe test mode (FR-PAY-01). Optional: without them, card checkout answers 'not set up' and the webhook refuses.
  STRIPE_SECRET_KEY: blankIsUnset(z.string().startsWith('sk_', 'must start with sk_').optional()),
  STRIPE_WEBHOOK_SECRET: blankIsUnset(z.string().startsWith('whsec_', 'must start with whsec_').optional()),
  // How customers pay by card. 'demo' (the default): a card form on our own page that checks the card and records
  // the payment, with no money taken (a university project). 'stripe': Stripe Checkout, which needs the two keys above.
  CARD_PAYMENTS: z.enum(['demo', 'stripe']).default('demo'),
  // FR-ADM-03 backups: the folder on the backup storage (another disk or a mounted bucket). Unset: no backups.
  BACKUP_DIR: blankIsUnset(z.string().optional()),
  // Folder holding pg_dump and pg_restore when they are not on PATH (Windows: C:Program FilesPostgreSQLin).
  PG_BIN: blankIsUnset(z.string().optional()),
}).transform((e) => ({ ...e, CLIENT_URL: e.CLIENT_URL ?? e.RENDER_EXTERNAL_URL ?? 'http://localhost:5173' }));

module.exports = { envSchema };
