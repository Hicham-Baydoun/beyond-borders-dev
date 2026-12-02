# M4 Booking

**Purpose:** Creating a booking with a row lock, holds, price (BR-01), traveler changes, cancellation, refund amount, status changes.

**Requirements:** FR-BKG-01 to FR-BKG-10; BR-01, BR-02, BR-04, BR-05

**API resources:** /bookings

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-34 to KAN-44)

- **Places left (FR-SRC-04):** `bookings.placesLeft(ids)`. Counts CONFIRMED bookings and PENDING ones whose hold
  has not ended, so an ended hold frees its places at once, even before the expiry job runs.
- **No overbooking (FR-BKG-03):** `placeBooking()` (online and agent) locks the departure row (`FOR UPDATE`),
  re-checks it, counts places in the same transaction, then inserts. Race tests run 20 rounds against real PostgreSQL.
- **Status changes (FR-BKG-10):** only through `stateMachine.js` + `changeStatus(tx, booking, to)`; emit with
  `announce(change, actor)` after the commit. Other modules (M5) use `withLockedBooking(reference, fn)` or
  `withLockedBookingById(id, fn)`.
- **Agent bookings (FR-BKG-07):** `POST /bookings` with `customerId` from staff: 24-hour hold, "Created by".
- **My Bookings and traveler changes (FR-BKG-05):** `GET /bookings` (customers: their own; staff: all, with
  `?q=` reference or customer, `?status=`, `?customerId=`), `PATCH /bookings/:ref/travelers` until 7 days before.
- **Cancel (FR-BKG-06):** `GET /bookings/:ref/refund-quote`, then `POST /bookings/:ref/cancel { reason }`.
  `refund.js` is the pure calculation; the policy in force when the booking was created comes from
  `admin.rulesFor(createdAt)` (M11); the refund itself is started in M5 (`payments.startRefund`).
- **Jobs (M12):** `expireHolds()` every minute (FR-BKG-08), `completeFinishedTrips()` daily at 00:05 and at
  startup (FR-BKG-09, also marks departures DEPARTED).
- Pages: `/book/:departureId`, `/bookings/:ref`, `/my-bookings`; staff `/agent/bookings`, `/agent/bookings/new`,
  `/agent/bookings/:ref`.
- Left for the team: branch on bookings (KAN-95).

## Branches (KAN-95)

- `booking.branchId`: the agent's branch for agent bookings (never taken from the request), the branch a super admin
  chooses, or null for online bookings ("Online" in lists and reports).
- Staff see their branch's bookings and the online bookings of their branch's customers (the customer's branch,
  M1); a super admin sees all and may filter with `?branchId=<id>|online`. Any other booking is 404 for branch staff,
  also by reference, and an agent books only for their branch's customers.
- Changing, cancelling, recording a payment or refund, or attaching a document on another branch's booking answers
  403 for branch staff (`assertStaffMayChange`); head office can.

## Child and infant prices (ENH-02, KAN-107)

- A package may have `childPercent` (ages 2 to 11) and `infantPercent` (under 2), whole percentages of the adult
  price. Empty means that age pays the adult price. The age is counted on the departure date (`ageOn()` in
  `shared/priceCategory.js`, shared with the booking form's running total).
- Price order: the BR-01 price (seasonal, then the best discount) is the adult price; the age percentage applies on
  top, rounded half-up to cents (`pricing.js` `travelerPrices()`).
- Each traveler stores `price` and `priceCategory` (ADULT, CHILD, INFANT), frozen at creation; `booking.totalPrice`
  is their sum and `booking.pricePerPerson` is the adult price. `priceLines` (one line per category) is in the
  booking API, in Stripe Checkout and on the invoice.
- Traveler changes (FR-BKG-05): a new date of birth that moves someone to another category is refused for customers
  ("contact the agency"); staff may make it, and the total follows (the frozen adult price times the package's rate).

## Extras (ENH-04, KAN-109)

- M2 owns `package_extra` (name, price, PERSON or BOOKING, refundable, active): `POST /packages/:id/extras`,
  `PATCH /extras/:id` (`{ active: false }` takes it off the package). M4 owns `booking_extra`, a frozen copy.
- `POST /bookings` takes optional `extras: [packageExtraId]`; per-traveler extras count every traveler. The total
  adds them; `linesOf(booking)` (exported as `priceLinesOf`) gives every price line, used by the review step, Stripe
  (M5) and the invoice (M6).
- Cancellation (FR-BKG-06): the policy percentage applies to the trip part of what was paid; refundable extras come
  back in full, non-refundable ones (insurance) never. The quote shows `tripRefund` and `extrasRefund` then.
- Reports (M10): the sales report has "Of which extras"; profit and loss already counts them in sales and revenue.

## Rooms and the single supplement (ENH-03, KAN-108)

- A package may have a `singleSupplement` (per single room); empty means single rooms are not offered.
- `POST /bookings` takes optional `rooms: [{ type: DOUBLE | TWIN | SINGLE, travelers: [index] }]`. Without it the
  server uses `defaultRooms()` (pairs in doubles, an odd one out in a single when offered). `roomProblem()` in
  `shared/rooms.js` is the one rule set, used by the booking form and the server: every adult and child in exactly
  one room, at most 2 in a double or twin (1 in a single), infants (under 2 on the departure date) need no bed.
- Each traveler stores `roomNo` and `roomType`; the booking freezes `singleSupplement`. The total is the travelers'
  prices plus single rooms x supplement, shown as its own line on the review step, in Stripe and on the invoice.
- Rooming list for the hotel: `GET /departures/:id/rooming-list` (staff; `?format=csv`), page
  `/agent/departures/:id/rooming-list`, linked from the staff booking page and the package editor. Confirmed (and
  completed) bookings only; names, dates of birth and age groups, no passports or prices. A super admin gets the
  whole departure (the list the hotel needs); branch staff get the bookings they see. The departure's waiting list
  works the same way (branch staff see and offer places to their own customers only).

## Waiting list (ENH-01, KAN-106)

- `waitlist_entry` (M4, `waitlist.js`): departure, customer, travelers, WAITING / OFFERED / BOOKED / EXPIRED / LEFT,
  `offerExpiresAt`. One active entry per customer and departure (partial unique index).
- Customers: `POST /waitlist` (only when fewer places are left than they need), `GET /waitlist` (My bookings, with
  their position), `DELETE /waitlist/:id` (leave). Trip page: "Join the waiting list" on a full date.
- When a booking is cancelled or a hold expires, the oldest WAITING entries that fit are OFFERED for 12 hours, under
  the departure's row lock, and emailed a link to the booking form (M8, `waitlist.offered`). `placesLeft()` counts an
  offer as taken for everyone except its customer, so search, the trip page and booking all agree.
- A booking by that customer on that departure uses the offer and marks the entry BOOKED (same transaction).
- M12 `expire-waitlist-offers` (every 10 minutes): unused offers become EXPIRED and go to the next entries.
- Staff: `GET /departures/:id/waitlist` and `POST /waitlist/:id/offer` (by hand, any order, if the places are free),
  shown under the rooming list of the departure.
