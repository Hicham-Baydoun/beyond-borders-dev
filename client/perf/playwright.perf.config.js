// NFR-PER-02 (KAN-71) timing run. Not part of CI: run it by hand and save the result in docs/test-results/.
//
//   cd client && npx playwright test -c perf/playwright.perf.config.js
//
// Same local test stack as the smoke suite (TEST database, never the shared one), but the web app on port 5174 and
// a test-only webhook secret, so the script can send signed payment results like Stripe does.
import { defineConfig, devices } from '@playwright/test';

export const PERF_WEBHOOK_SECRET = 'whsec_perf_timing_only';
const DATABASE_URL = process.env.E2E_DATABASE_URL || 'postgresql://bbtms:bbtms@localhost:5432/bbtms_test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.js',
  globalSetup: '../e2e/global-setup.js',
  workers: 1,
  timeout: 10 * 60_000,
  reporter: 'list',
  use: { baseURL: 'http://localhost:5174', ...devices['Desktop Chrome'] },
  webServer: [
    {
      command: 'node src/index.js',
      cwd: '../../server',
      url: 'http://localhost:4000/api/v1/health/live',
      reuseExistingServer: process.env.PERF_REUSE === '1', // a server already under load (KAN-70, KAN-71)
      timeout: 60_000,
      env: {
        NODE_ENV: 'test',
        DATABASE_URL,
        SESSION_SECRET: 'perf-only-session-secret-not-used-anywhere',
        ENCRYPTION_KEY: '0'.repeat(64),
        ALLOW_CLOCK_CONTROL: 'false',
        STRIPE_SECRET_KEY: 'sk_test_perf_only_not_real',
        STRIPE_WEBHOOK_SECRET: PERF_WEBHOOK_SECRET,
      },
    },
    {
      command: 'npx vite --port 5174 --strictPort',
      cwd: '..',
      url: 'http://localhost:5174',
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
