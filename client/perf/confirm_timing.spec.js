// NFR-PER-02 (KAN-71), TC-PER-02-01: the confirmation page shows "confirmed" within 5 seconds of the payment
// result. For each of 30 bookings: open the success page (it starts polling, as after Stripe's redirect), send the
// signed checkout.session.completed webhook, and time from sending it until the page says the booking is confirmed.
// Run: see playwright.perf.config.js. The summary is printed at the end; copy it into docs/test-results/.
import { createRequire } from 'node:module';
import { expect, test } from '@playwright/test';
import { E2E_CUSTOMER, E2E_TRIP } from '../e2e/accounts.js';
import { PERF_WEBHOOK_SECRET } from './playwright.perf.config.js';

const require = createRequire(import.meta.url);
const Stripe = require('stripe');

const RUNS = Number(process.env.PERF_RUNS || 30);
const LIMIT_MS = 5000;
const stripe = new Stripe('sk_test_signing_only');

function signedWebhook(booking) {
  const session = {
    id: `cs_perf_${booking.reference}`,
    payment_status: 'paid',
    payment_intent: `pi_perf_${booking.reference}`,
    amount_total: Math.round(Number(booking.totalPrice) * 100),
    currency: 'usd',
    metadata: { bookingReference: booking.reference },
  };
  const payload = JSON.stringify({ id: `evt_perf_${booking.reference}`, object: 'event', type: 'checkout.session.completed', data: { object: session } });
  return { payload, signature: stripe.webhooks.generateTestHeaderString({ payload, secret: PERF_WEBHOOK_SECRET }) };
}

const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];

test(`TC-PER-02-01: ${RUNS} bookings show "confirmed" within 5 s of the payment result`, async ({ page }) => {
  await page.request.post('/api/v1/auth/login', { data: { email: E2E_CUSTOMER.email, password: E2E_CUSTOMER.password } });
  const search = await (await page.request.get(`/api/v1/search?destination=${encodeURIComponent(E2E_TRIP.destination)}`)).json();
  const departureId = search.results[0].departureId;

  const times = [];
  for (let i = 0; i < RUNS; i += 1) {
    const created = await page.request.post('/api/v1/bookings', {
      data: { departureId, travelers: [{ fullName: `Perf Traveler ${i + 1}`, dateOfBirth: '1990-01-01', passportNo: `P${String(1000000 + i)}`, passportExpiry: '2036-01-01' }] },
    });
    expect(created.status()).toBe(201);
    const { booking } = await created.json();

    await page.goto(`/payment/success?ref=${booking.reference}`);
    await expect(page.getByText('We are waiting for confirmation from the payment provider.')).toBeVisible();

    const { payload, signature } = signedWebhook(booking);
    const sentAt = Date.now();
    const res = await page.request.post('/api/v1/payments/webhook', { headers: { 'content-type': 'application/json', 'stripe-signature': signature }, data: payload });
    expect((await res.json()).result).toBe('confirmed');
    await expect(page.getByText('Payment received. Your booking is confirmed.')).toBeVisible({ timeout: 15_000 });
    times.push({ reference: booking.reference, ms: Date.now() - sentAt });
  }

  const sorted = times.map((t) => t.ms).sort((a, b) => a - b);
  const summary = {
    runs: times.length,
    minMs: sorted[0],
    medianMs: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    maxMs: sorted.at(-1),
    over5s: times.filter((t) => t.ms > LIMIT_MS).map((t) => t.reference),
  };
  console.log('NFR-PER-02 confirmation timing', JSON.stringify(summary));
  console.log(times.map((t, i) => `${String(i + 1).padStart(2)}  ${t.reference}  ${t.ms} ms`).join('\n'));
  expect(summary.over5s).toEqual([]);
});
