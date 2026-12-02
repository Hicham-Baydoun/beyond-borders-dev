# M7 Customers

**Purpose:** Customer records created by agents, customer search, booking history.

**Requirements:** FR-CUS-01 to FR-CUS-03

**API resources:** /customers (agents and administrators only; branch staff see their own branch's customers)

The customer table belongs to M1, so M7 has no tables: it calls `accounts.createCustomerByStaff`,
`getCustomer`, `updateCustomer` and `searchCustomers`, and adds booking counts from M4.

## Built so far (KAN-53, KAN-54)

- `POST /customers`: an ACTIVE customer with no password; they get a set-password link valid for 72 hours.
  A taken email answers 409 with the existing `customerId`.
- `PATCH /customers/:id`, `GET /customers/:id`.
- `GET /customers?search=`: name or email (partial, any case) or phone (6+ digits, with or without +961 and
  spaces); at most 20 results. An empty search lists the newest customers.
- Pages: `/agent/customers`, `/agent/customers/:id` (details and booking history).

## Customers by branch

- Every customer belongs to a branch (or to none: head office's). Search, the record, edits, notes and tags answer
  404 for a customer of another branch; super admins see every customer and the Branch column.
- A new customer gets the agent's branch; a super admin chooses one or none. A taken email of a customer the agent
  cannot see answers 409 with advice to ask head office, without the record's id.
- `PUT /customers/:id/branch { branchId | null }` (super admins): move a customer; the page shows "Move customer".
- Left for the team: the customer booking history requirement in full (KAN-55).

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Saved trips (ENH-08, KAN-113)

Table `saved_package` (migration `20261202191000_saved_packages`): customer, package, `alerts` (off until the customer
turns them on) and `lastPrice`, the price a drop is measured from. Code in `savedTrips.js`.

- `PUT /saved-trips/:packageId` saves (twice is fine), `DELETE` unsaves, `PATCH { alerts }` turns alerts on or off
  (turning them on starts from today's price). Customers only; visitors clicking the heart go to log in first.
- `GET /saved-trips`: `{ trips, gone }`. Trips come with the next departure and the "From" price of M3's
  `packageSummaries()`, so they match the package page. `gone`: saved packages taken off the site (archived), shown
  as a note with a "Remove from my list" button; they send no alerts. `GET /saved-trips/ids`: the hearts and the
  menu count.
- Alerts: M7 listens to `catalog.changed` (a new departure or departure series, a package price change, a discount
  or seasonal price added, changed or deleted, a departure's dates changed) and emails customers with alerts on
  through M8 (`savedTripAlert`) when the lowest price per person dropped below `lastPrice` or new dates were added.
  The M12 job `saved-trip-prices` (daily 09:00) checks every package with alerts again, for discounts whose first
  day comes later.
- At most one email per customer, trip and week (Monday to Sunday at the agency): the outbox dedupe key is
  `saved-trip:<customerId>:<packageId>:<Monday>`. A price drop the limit held back keeps its `lastPrice`, so next
  week's job tells it if the price is still lower.
- Each email has a "Stop alerts" link, `/saved-trips/alerts-off?id=&t=`, where `t` is an HMAC-SHA256 of the saved
  trip's id (key: `ENCRYPTION_KEY`). `POST /saved-trips/alerts-off` turns that trip's alerts off without logging in;
  a changed link answers 400.
- Closing the account (ENH-19, M1 `privacy.remove`) deletes the customer's saved trips in the same transaction.
