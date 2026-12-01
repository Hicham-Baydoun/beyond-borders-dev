# Safety and database checks

Two commands tell you whether the configuration and the data are healthy. Run them before an official deploy, after a migration, and whenever something looks wrong.

```bash
npm run check:safety   # configuration only, no database
npm run check:db       # data consistency, READ ONLY
npm run check:all      # both
```

Options: `--json` for machine-readable output, `--samples=20` to list more rows per problem.
For example: `npm run check:db -w server -- --samples=20`.

The exit code is **1** when an error-level check fails, so a script or pipeline can stop on it. Warnings never change the exit code.

## Which database?

`check:db` uses `DATABASE_URL` from `server/.env`. Check which database that is before you read the results. The checks run inside one `READ ONLY` transaction, so they cannot change anything, even on the shared or production database.

## Safety checks (configuration)

| Check | Level | What it protects |
| --- | --- | --- |
| Every setting has a valid value | error | The server would refuse to start. Every bad setting is listed by name, never by value. |
| `TIME_ZONE` is a real time zone | error | Agency dates, report periods, maintenance windows |
| Stripe keys are set together | error | With only one key, customers pay but bookings never confirm, or checkout cannot start. |
| Stripe test key outside production, live key only in production | warning | Real cards charged by a test system, or no money taken in production |
| `ENCRYPTION_KEY` is not a placeholder | error in production | Passport numbers (NFR-SEC-03) |
| Clock control locked, real `SESSION_SECRET`, `CLIENT_URL` on HTTPS, `sslmode=require` | error, production only | NFR-SEC-01, sessions, data in transit |
| Hosted database, real SMTP server, Stripe switched on | warning, production only | Emails reaching customers, card payments |

## Database checks (read only)

| Area | Error checks | Warning checks |
| --- | --- | --- |
| Places and bookings | No overbooked departure. Totals = price × travelers (1–9). Readable 6-character references. | Confirmation and cancellation times recorded |
| Money | Confirmed bookings fully paid. No money kept on pending or expired bookings. Refunds never above payments. Refund statuses agree with the booking. Every payment row has its receipt or gateway id. | Paid more than the total with no refund started |
| Catalog and policy | Departure dates and places valid. Promotions valid; seasonal prices never overlap. The cancellation policy covers every day from 0 upwards, once. Reviews only on completed trips. | The policy table is empty (built-in Table 20 used) |
| Accounts and security | At least one active super admin. Agents and administrators in an open branch. Passwords stored as bcrypt hashes. Emails lower-case, one account per email. Passports encrypted, and this server's `ENCRYPTION_KEY` can read them. | Upcoming travelers whose passport expires before the return date |
| Timed jobs and email | | Holds not expired after 10 minutes. Finished trips still Confirmed. Past departures still Open. Failed or stuck emails. |
| Schema | Every migration in the code is applied and none failed | |

The passport check decrypts the 200 newest passport numbers. If it fails with "cannot be decrypted with this key", do **not** change the key: restore the one the data was written with.

Problem rows are shown by booking reference or id only. Names, emails, passwords and passport numbers are never printed.

## When a check fails

Each failed check prints what to do next. The common ones:

- **No active super admin:** `npm run make-super-admin -w server -- you@example.com "Your Full Name"`, then set the password through "Forgot password?" on the login page.
- **Migration not applied:** `cd server && npx prisma migrate deploy`.
- **Timed job warnings:** look for `[job] <name>` in the server log; the job can be run by hand on staging with `POST /api/v1/test/jobs/<name>/run`.

The code is in `server/src/lib/checks/` (`safety.js`, `database.js`), the command in `server/scripts/checks.js`, and the tests in `server/tests/databaseChecks.test.js` and `server/tests/unit/safetyChecks.unit.test.js`.
