// Loads and validates environment variables once at startup. The rules live in envSchema.js.
// For a full report of every configuration problem, run `npm run check:safety`.
require('dotenv').config();
const { envSchema } = require('./envSchema');

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  console.error('Invalid environment configuration:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

if (parsed.data.NODE_ENV === 'production' && parsed.data.ALLOW_CLOCK_CONTROL) {
  console.error('ALLOW_CLOCK_CONTROL must be false in production.');
  process.exit(1);
}

module.exports = parsed.data;
