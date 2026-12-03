# M7 Customers

**Purpose:** Customer records created by agents, customer search, booking history.

**Requirements:** FR-CUS-01 to FR-CUS-03

**API resources:** /customers (agents and administrators only; branch staff see their own branch's customers),
/profile/travelers (customers, ENH-07)

The customer table belongs to M1: M7 calls `accounts.createCustomerByStaff`, `getCustomer`, `updateCustomer` and
`searchCustomers`, and adds booking counts from M4. M7's own table is `saved_traveler` (ENH-07).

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

## Saved travelers (ENH-07, KAN-112)

- Table `saved_traveler` (migration `20261202190000_saved_travelers`): name, date of birth, passport number
  (AES-256-GCM, like `traveler`; NFR-SEC-03) and expiry. At most 20 per customer (`MAX_SAVED_TRAVELERS`).
- `GET/POST /profile/travelers`, `PATCH/DELETE /profile/travelers/:id`: the customer's own, passports as `**372`.
  Editing with an empty passport number keeps the saved one. Another customer's id answers 404.
- `GET /customers/:id/saved-travelers`: staff, full passport numbers (as on bookings, `toTravelerDto`). Same branch
  rule as the record: another branch's customer answers 404.
- Booking form (online and New booking): "Choose saved travelers" chips and "Add all"; a chosen traveler is sent
  with `savedTravelerId` and may leave the passport number empty, and M4 asks M7 (`withSavedPassports`) for the
  saved number. Only the booking customer's saved travelers are found. "Save these travelers for next time"
  (`saveTravelers`) saves new ones and updates the chosen ones (or the one with the same name and date of birth)
  after the places are held; it never fails the booking. A booking copies the details into its own travelers, so
  editing or deleting a saved traveler never changes it.
- Passport reminder: M12 `passport-reminders` (daily 08:45) runs M8's `sendPassportReminders`: one email per
  passport that expires within 6 months (`expiryReminderSentAt`, cleared when the number or expiry changes, plus
  the outbox dedupe key `passport-expiry:<id>:<last 3>:<expiry>`). Only the last 3 characters are in the email.
- Closing the account (ENH-19) deletes the saved travelers in the same transaction; the data export lists them.
- Tests: `__tests__/savedTravelers.test.js`, `client/src/lib/savedTravelers.test.js`.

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
