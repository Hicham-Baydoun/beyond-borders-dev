# M1 Accounts and Access

**Purpose:** Registration and email confirmation, login and lockout, sessions, password reset, roles, staff accounts, branches.

**Requirements:** FR-ACC-01 to FR-ACC-06

**API resources:** /auth, /staff, /branches

**Tables:** customer, staff_user, branch, auth_token

## Roles and branches

| Role | Branch | Can do |
| --- | --- | --- |
| SUPER_ADMIN | none (head office) | Everything an administrator can, in every branch. Opens and closes branches, manages every staff account. Runs what every branch shares: catalog, promo codes, reviews, cancellation rules, settings, maintenance, the audit log, the email outbox and the customer tag list. |
| ADMINISTRATOR | one | Their own branch only: its travel agents, bookings, payments, cash, expenses, alerts and reports. Reads the cancellation rules. Gets 403 on head office's functions. |
| AGENT | one | Front desk. |

Routes keep using `requireRole(Roles.ADMINISTRATOR)`: a super admin passes it too. Use `requireRole(Roles.SUPER_ADMIN)`
for head-office-only functions: anything that changes or shows every branch's data (the catalog, settings, the outbox).
The staff menu marks the same pages `roles: ['SUPER_ADMIN']` (client/src/config/menus.js).

**Showing branch data (bookings, payments, reports):** never filter by hand. Ask M1:

```js
const accounts = require('../m01-accounts/service');
const branchId = accounts.branchScope(req.user); // null = every branch (super admin)
const where = branchId === null ? {} : { branchId };
```

`req.user` carries `branchId` and `branchName` (null for customers and super admins).

**Customers belong to a branch** (`customer.branchId`, null = head office's). Branch staff see their own branch's
customers only (`accounts.getCustomerFor(user, id)`, `seesCustomer(user, customer)`; others are 404); super admins
see everyone. A customer chooses an open branch when they register (`GET /branches/open` is public) and can change it
on the profile (`GET/PUT /profile/branch`); an agent's new customer gets the agent's branch; a super admin moves a
customer with `PUT /customers/:id/branch` (M7). The migration gave existing customers the branch of the staff member
who created them, otherwise of their latest booking made at a branch.

Bookings follow the same rule (`branchFilter()`): branch staff see their branch's bookings and the online bookings
of their branch's customers; an online booking of a customer with no branch is head office's.

**First super admin:** the migration puts existing staff in a "Head office" branch and promotes nobody.
After deploy, the project owner runs `npm run make-super-admin -w server -- <email> "<Full Name>"` once
(it creates the account if needed; set the password with "Forgot password?").

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Two-step sign-in for staff (KAN-122)

After the password, staff may have to give a 6-digit code from an authenticator app (TOTP, RFC 6238). The first
time, the login page shows a QR code and then 10 one-time recovery codes; the secret is stored encrypted
(`lib/crypto.js`), the recovery codes hashed. 5 wrong codes lock the account for 15 minutes, like passwords.

Who is asked for a code:

- super admins and administrators, once `REQUIRE_TWO_STEP_FOR_ADMINS=true`. Leave it `false` while administrators
  cannot all enrol a phone (shared test accounts); turning it on ends their sessions, and each one sets up the
  authenticator at the next sign-in;
- an agent an administrator required it for ("Require two-step" on the Staff page);
- anyone already enrolled, whatever the setting.

A super admin can reset a lost authenticator ("Reset two-step"): the person sets it up again at the next sign-in.
Customers are never asked.
