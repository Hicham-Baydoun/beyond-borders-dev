// NFR-PER-01 (KAN-70), TC-PER-01-01, the browser's side: from the click on Search until the results of that search are
// on the page, 30 times. Run it while perf/search_load.js (k6) keeps 100 users searching, against the same server:
//   PERF_REUSE=1 E2E_DATABASE_URL=<load database> npx playwright test -c perf/playwright.perf.config.js search_timing
import { expect, test } from '@playwright/test';

const RUNS = Number(process.env.PERF_RUNS || 30);
const LIMIT_MS = 3000;
const PLACES = ['Turkey', 'Jordan', 'Greece', 'Italy', 'Georgia'];

test(`TC-PER-01-01: ${RUNS} searches show their results within 3 s of the click`, async ({ page }) => {
  await page.goto('/search');
  const times = [];
  for (let i = 0; i < RUNS; i += 1) {
    const place = PLACES[i % PLACES.length];
    await page.getByLabel('Where to?').fill(place);
    // The answer to this search, not to one still on its way.
    const answer = page.waitForResponse((r) => r.url().includes('/api/v1/search?') && new URL(r.url()).searchParams.get('destination') === place);
    const clickedAt = Date.now();
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const { results } = await (await answer).json();
    if (results.length) await expect(page.getByText(new RegExp(`^${results.length.toLocaleString('en-GB')} departures?$`))).toBeVisible();
    else await expect(page.getByText(/No trips|no trips/).first()).toBeVisible();
    times.push(Date.now() - clickedAt);
  }
  const sorted = [...times].sort((a, b) => a - b);
  const p95 = sorted[Math.ceil(0.95 * sorted.length) - 1];
  console.log('NFR-PER-01 search timing in the browser', JSON.stringify({ runs: times.length, minMs: sorted[0], medianMs: sorted[Math.floor(sorted.length / 2)], p95Ms: p95, maxMs: sorted.at(-1) }));
  expect(p95).toBeLessThanOrEqual(LIMIT_MS);
});
