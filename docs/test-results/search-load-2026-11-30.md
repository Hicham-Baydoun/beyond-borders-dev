# Search under load (NFR-PER-01, KAN-70), 30 November 2026

**Requirement:** search results within 3 seconds for 95% of requests, with up to 100 users online at once.

## Load data

`server/scripts/seed-load.js` into a separate local database `bbtms_load` (never the shared one; the script refuses
Neon, the app's own database, and any database without "load" in its name):

| Destinations | Packages | Departures | Customers | Bookings | Travelers |
| --- | --- | --- | --- | --- | --- |
| 40 | 200 | 1,500 | 2,000 (+100 booker accounts) | 20,000 | 38,500 |

`perf/check_overbooking.sql` on the seeded data: **0** departures over their total (the fullest has 27 of 40).
The first seed version overfilled 228 departures. The check caught it, and the seed was fixed before measuring.

## Query plans (EXPLAIN ANALYZE on the load data)

| Query (one search makes all three) | Before | After |
| --- | --- | --- |
| Candidate departures, no filter (index on `departureDate`) | 1.2 ms | 1.2 ms |
| Candidate departures, text + dates | 0.8 ms | 0.8 ms |
| Places left for 200 departures | 9.3 ms, **sequential scan of all 40,000 travelers** | 7.0 ms, index on `traveler.bookingId` |

There was no index on `traveler.bookingId` (PostgreSQL does not index foreign keys by itself), so every search and
every booking scanned the whole traveler table. Migration `20261130182000_traveler_booking_index` adds it, so the
cost now grows with the departures searched, not with all bookings ever made.

## Indicative run (development laptop, not the acceptance run)

API in development mode on the laptop against `bbtms_load`; 100 users searching with random criteria (place,
dates, budget, travelers, sort), 1 to 3 s apart, for 2 minutes, each user with its own address:

| Users | Requests | Failed | Median | p95 | p99 | Max |
| --- | --- | --- | --- | --- | --- | --- |
| 100 | 5,999 | 0 | 7 ms | 15 ms | 328 ms | 390 ms |

p95 is 15 ms against a 3,000 ms target.

## Acceptance runs (k6, on hardware matching the Appendix A minimum)

Run on a laptop on 3 December 2026 (both passed): see `load-acceptance-2026-12-03.md`. Still to run on the pilot server:

```bash
k6 run -e BASE_URL=http://<server>:4000 perf/search_load.js                                   # TC-PER-01-01
k6 run -e BASE_URL=http://<server>:4000 -e WEBHOOK_SECRET=<server's secret> perf/mixed_load.js  # TC-PER-01-02
psql <load database URL> -f perf/check_overbooking.sql                                         # must print 0
```

Thresholds in the scripts: `http_req_duration{name:search} p(95)<3000` and `http_req_failed rate<0.01`. Run
TC-PER-02-02 (10 confirmations, `client/perf`) during the mixed run.
