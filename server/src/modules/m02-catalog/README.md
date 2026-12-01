# M2 Catalog

**Purpose:** Destinations, photos, packages, departures, seasonal prices and promotions; cancelling a departure.

**Requirements:** FR-CAT-01 to FR-CAT-05

**API resources:** /destinations, /packages, /departures

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-26 to KAN-29)

- Destinations (archive/restore, never deleted) and photos: `POST /destinations/:id/photos` (field `photos`, JPG/PNG,
  5 MB, type checked from the file's bytes), served by `GET /photos/:id`. Files go through `src/adapters/storage.js`.
- Packages, departures (date in the future by the staging clock; places can't drop below what is held) and price rules.
- **BR-01:** `pricing.js` `computePrice()` is a pure, unit-tested function. Other modules call
  `catalog.priceFor(departureId, bookingDate)` or `catalog.pricesFor(ids, bookingDate)` (one query for many).
- **ENH-02 (KAN-107):** packages may have `childPercent` and `infantPercent`; the price also carries `childPrice` and
  `infantPrice` when they are set. See the M4 README, "Child and infant prices".
- Admin pages: `/admin/catalog` and `/admin/catalog/packages/:id`.
- Every change emits `catalog.changed` for the audit log (FR-ADM-01).
- Left for the team: cancel a departure with refunds (FR-CAT-05, KAN-30); trip cost per traveler (KAN-97).

## Cancel a departure (KAN-30)

`GET /departures/:id/cancel-preview` lists the Pending and Confirmed bookings with what each gets back (100% of what
was paid). `POST /departures/:id/cancel { reason }` sets the departure CANCELLED, then M4 cancels each booking
(`cancelForDeparture`) and M5 starts the refunds; M8 emails every customer. Running it again finishes any booking
a failure left behind.

## Trip cost (KAN-97)

`departure.costPerPerson` (optional, 0 allowed): what one traveler costs the agency. Only the admin package view and
`getDepartureCosts(ids)` (for M10) return it; public search, package and departure answers never do. The admin
departure form shows the margin per traveler, and the list flags "Cost missing".

## Promo codes (ENH-05, KAN-110)

- `promo_code` (M2): code (stored upper-case, matched case-insensitively), PERCENT or AMOUNT, valid from/to, total
  and per-customer limits, optional list of packages, active. Admin page `/admin/promo-codes`: `GET`/`POST
  /promo-codes`, `PATCH /promo-codes/:id { active }`. Codes are never edited because bookings refer to them.
- `catalog.promoCodeFor(text, { packageId })` checks the code (unknown, deactivated, not started, expired, other
  trip). M4 counts the uses under the code's row lock (`lockPromoCode`): a use is a paid booking or a hold still
  running, so an expired hold or a booking cancelled before payment gives it back.
- BR-01 still gives one discount: in M4 `priceBooking()` the code replaces the automatic discount only when it saves
  more; otherwise the automatic one stays and `promoNotice` says why. It applies to the trip, never to extras, and
  never below $0. The booking freezes `promoCodeId` and `promoDiscount`, shown as a negative "Code X" line (Stripe
  then gets the total as one line, as it takes no negative lines).
- `POST /bookings/quote` prices the booking form with the code before anything is reserved.
- Sales report: `?promoCodeId=` (the Reports page has a "Promo code" filter, linked from each code's revenue).
