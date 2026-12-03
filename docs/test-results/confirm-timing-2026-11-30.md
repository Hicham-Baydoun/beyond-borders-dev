# Confirmation page timing (NFR-PER-02, KAN-71), 30 November 2026

**Requirement:** the booking confirmation page appears within 5 seconds after the payment result is received.

**How it was measured:** `client/perf/confirm_timing.spec.js` (Playwright, Chromium), run with
`npx playwright test -c perf/playwright.perf.config.js` on a development laptop (Windows 11, local PostgreSQL 16
test database, API and Vite dev server on the same machine). For each booking the script:

1. creates the booking as the smoke customer (1 traveler),
2. opens `/payment/success?ref=<reference>`, the page Stripe redirects to, which starts polling,
3. sends the signed `checkout.session.completed` webhook (signed with Stripe's own library, as in the API tests),
4. times from sending the webhook until the page shows "Payment received. Your booking is confirmed."

The time includes the webhook's processing and commit, the page's next poll (every 1 s, `client/src/lib/poll.js`)
and rendering. It does not include Stripe's own delay before it sends the webhook; the requirement starts the clock
when the result is received.

## TC-PER-02-01: 30 bookings, each at 5 s or less

| Runs | Min | Median | p95 | Max | Over 5 s |
| --- | --- | --- | --- | --- | --- |
| 30 | 1,352 ms | 1,363 ms | 1,371 ms | 1,372 ms | none |

**Result: pass.** Every booking was shown as confirmed in under 1.4 s. Most of that time is the wait for the
page's next poll (1 s).

On the server, each card payment now logs one line, so the same measurement can be made from production logs:

```
{"event":"payment-timing","reference":"K7P2QX","result":"confirmed","receivedAt":"...","committedAt":"...","ms":38}
```

## TC-PER-02-02: 10 bookings during the 100-user load test

To run with the KAN-70 load test (k6) on hardware matching the Appendix A minimum:
`PERF_RUNS=10 npx playwright test -c perf/playwright.perf.config.js` while `perf/search_load.js` is running.
**Run on 3 December 2026:** 10 of 10 under 1.4 s, on a laptop. See `load-acceptance-2026-12-03.md`.
