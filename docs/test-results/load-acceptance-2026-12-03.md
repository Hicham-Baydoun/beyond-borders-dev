# Load and timing runs, 3 December 2026 (KAN-70, KAN-71)

**Requirements:** NFR-PER-01, search results within 3 seconds for 95% of requests with 100 users online. NFR-PER-02, the
confirmation page within 5 seconds of the payment result.

## Where it ran

| | |
| --- | --- |
| Machine | Development laptop: AMD Ryzen 9 5900HX (8 cores), 15 GB memory, Windows 11 |
| API | One Node process in development mode, **limited to two physical cores** (processor affinity) |
| Database | PostgreSQL 16 on the same laptop, not limited; a private clone of `bbtms_load` (200 packages, 20,000 bookings) |
| Load | k6 2.4.0 on the same laptop, straight to Node on port 4000 |
| Code | `main` with PRs #69, #73, #85, #86, #90 and #92 merged locally |

**This is not the server of SRS Appendix A** (2 cores, 4 GB, Linux). The two-core limit applies to the API only, and the
laptop's cores are faster than the minimum. The margins are large (14.5 ms against 3,000 ms), but a run on the pilot
server is still the strict acceptance run.

## TC-PER-01-01: 100 users searching for 10 minutes

| | Requests | Failed | Median | p95 | p99 | Max |
| --- | --- | --- | --- | --- | --- | --- |
| API (k6, `perf/search_load.js`) | 29,997 | 0 | 7.1 ms | 14.5 ms | 16.4 ms | 378 ms |

Both thresholds passed (p95 under 3,000 ms, under 1% failed).

In the browser (`client/perf/search_timing.spec.js`, Chromium): from the click on Search until the results of that search
are on the page, 30 times, while 100 k6 users kept searching for 90 seconds:

| Runs | Min | Median | p95 | Max |
| --- | --- | --- | --- | --- |
| 30 | 177 ms | 189 ms | 249 ms | 511 ms |

**Result: pass** (on this machine).

## TC-PER-01-02: 80 users searching, 20 booking and paying, for 10 minutes

| | |
| --- | --- |
| Search p95 | 14.7 ms |
| Booking checks (created, or correctly refused as full; payment recorded) | 100% |
| Departures with more places held or confirmed than their total (`perf/check_overbooking.sql`) | **0** |

The 20 bookers all press on the same five departures. They filled them (69 bookings); every later attempt got the correct
answer "full" (409), which k6 counts as a failed request (12% of all requests) and the script counts as a pass.

**A first run is not counted.** `mixed_load.js` logged each booker in once, but k6 clears cookies before every iteration,
so from the second booking on every request got 401 and the run proved nothing about overbooking. `noCookiesReset: true`
fixes it.

**Result: pass** (on this machine).

## TC-PER-02-02: 10 confirmations during the 100-user load

`client/perf/confirm_timing.spec.js` with `PERF_RUNS=10`, while `search_load.js` was running:

| Runs | Min | Median | p95 | Max | Over 5 s |
| --- | --- | --- | --- | --- | --- |
| 10 | 1,354 ms | 1,364 ms | 1,375 ms | 1,375 ms | none |

**Result: pass** (on this machine). TC-PER-02-01 (30 bookings without load) passed on 30 November 2026, see
`confirm-timing-2026-11-30.md`.

## To repeat it

```bash
k6 run -e BASE_URL=http://<server>:4000 perf/search_load.js
k6 run -e BASE_URL=http://<server>:4000 -e WEBHOOK_SECRET=<server's secret> perf/mixed_load.js
psql <load database URL> -f perf/check_overbooking.sql          # must print 0
# while search_load.js runs, against the same server and database (a database whose name ends in "test"):
PERF_REUSE=1 E2E_DATABASE_URL=<load database URL> npx playwright test -c perf/playwright.perf.config.js search_timing
PERF_REUSE=1 PERF_RUNS=10 E2E_DATABASE_URL=<load database URL> npx playwright test -c perf/playwright.perf.config.js confirm_timing
```
