## What this PR does

Jira: KAN-

<!-- One or two sentences. What changes for the user or the team? -->

## How to test

<!-- The test cases this covers (TC-...), the automated tests added, and any steps to check by hand. -->

1.

## Screenshot (UI changes)

<!-- The changed page at 360 px wide. -->

## Checklist

- [ ] Branch is named after the ticket (for example `feature/KAN-42-login`)
- [ ] CI is green (lint, tests, build, security)
- [ ] CodeRabbit comments are answered or fixed
- [ ] Module only touches its own tables; other modules are called through their `service.js`
- [ ] Time comes from `lib/clock.js`, not `new Date()`
- [ ] Frontend pages checked at 360x740 in DevTools (screenshot below); new pages added to `client/e2e/smoke.spec.js`
- [ ] Traveler data leaves the server only through `toTravelerDto()` (passport masked for customers)
- [ ] Bookings, payments or reports shown to staff are filtered with `accounts.branchScope(req.user)`
- [ ] Nothing logs request bodies, passwords, tokens or passport numbers (use `redact()` from `lib/redact.js`)
- [ ] No secrets, `.env` files or real passport numbers in the diff
- [ ] A new Prisma migration is named in the PR title; the owner applies it to the shared database after merge and tells the team to pull
- [ ] README or `docs/` updated when setup, scripts or behaviour changed
- [ ] Reviewed by a second team member
