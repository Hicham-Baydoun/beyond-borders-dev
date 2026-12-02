# M11 Administration and Audit

**Purpose:** Audit log, cancellation policy, planned-maintenance notices.

**Requirements:** FR-ADM-01, FR-ADM-02, FR-ADM-04, NFR-AVA-01 (maintenance notices)

**API resources:** /admin, /maintenance/upcoming (public, read by the site-wide banner)

**Who:** maintenance, settings and the audit log concern the whole agency, so only super admins use them; branch
administrators get 403. Branch administrators keep their branch's expenses and alerts, and read the cancellation rules.

**Maintenance rules (NFR-AVA-01):** announced at least 24 h ahead; start and end between 00:00 and 06:00
agency time (`TIME_ZONE`, default Asia/Beirut) on the same night; actual times are recorded afterwards.

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Audit log (KAN-65, KAN-66)

- `audit.js` listens to every event on the bus and writes one entry: actor (staff, customer, visitor or System),
  action (the event name), record (booking reference, staff, customer...) and details. Modules only emit events.
- `GET /admin/audit` (super admins; the log records every branch): filters actor, action prefix, entity, entityId, from/to (agency days), page
  of 50. Every write route answers 405, and the database refuses UPDATE, DELETE and TRUNCATE on audit_log_entry
  (trigger in migration 20261130150000).

## Cancellation policy (KAN-67)

`GET /admin/cancellation-policy` (administrators) returns the current rules and their history.
`PUT /admin/cancellation-policy { rules }` (super admin only, the policy applies to every branch) saves a new full set
valid from now; old rows are never edited. `rulesFor(createdAt)` gives each booking the set that was in force when it
was made. The shared schema refuses gaps, overlaps and percentages outside 0-100.

## Branch expenses (KAN-98)

Table `branch_expense` (month = 1st of the month, category, amount > 0, note). `/admin/expenses` GET/POST and
`/admin/expenses/:id` PATCH/DELETE: branch administrators work on their own branch only (other branches answer 404),
a super admin on every branch (and must choose one when adding). Each change emits expense.added / changed / deleted
for the audit log. `getExpenseTotals({ from, to, branchId })` gives totals per branch and month for M10.
