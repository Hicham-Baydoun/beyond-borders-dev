# M5 Payment and Refund

**Purpose:** Gateway checkout and webhook, office payments, card and office refunds.

**Requirements:** FR-PAY-01 to FR-PAY-04, FR-PAY-06; BR-03

**API resources:** /payments, /payments/webhook

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built so far (KAN-45 to KAN-49, except invoices)

- `src/adapters/paymentGateway.js` is the only file that imports `stripe`. Set `STRIPE_SECRET_KEY` and
  `STRIPE_WEBHOOK_SECRET` (test mode) in `server/.env`; without them checkout answers 503 "not set up".
- `POST /payments/checkout` sends the customer to Stripe Checkout for the full total (FR-PAY-02).
- `POST /payments/webhook` (no session; the Stripe signature is the authentication) confirms the booking in one
  transaction, once per payment intent. Paid too late or the wrong amount: recorded, refunded automatically, and
  `payment.late` is emitted for the admin. `refund.updated` events complete card refunds.
- `POST /payments/office` (staff): cash or bank transfer, full amount only, receipt or transfer number required.
- Refunds (FR-PAY-06): `startRefund()` (called by M4 after a cancellation) pays back the way the money came in.
  Card: through the gateway. Cash or transfer: PENDING until an agent records it with
  `POST /payments/refunds/:id/complete`; the to-do list is `GET /payments/refunds?status=PENDING`. When the last
  pending refund completes, the booking becomes REFUNDED.
- Local testing: `stripe listen --forward-to localhost:4000/api/v1/payments/webhook`, card 4242 4242 4242 4242.
- Pages: `/payment/success`, `/payment/cancelled`; staff `/agent/payments` (refunds) and the record-payment form
  on `/agent/bookings/:ref`.
- Left for the team: invoices (KAN-50), payments by branch (KAN-96), an admin alert list for `payment.late` and
  `refund.failed`.

## Branches (KAN-96)

A payment belongs to its booking's branch (no copy on the payment row). The refunds list follows the same scope as
bookings, with `?branchId=` for super admins; office payments and refund completion on another branch's booking
answer 403 for branch staff.

## Pay-by-link (ENH-06, KAN-111)

- `POST /payments/links { reference }` (staff): emails the customer of a PENDING booking a link to `/pay/<token>`.
  The token is an M1 `auth_token` (purpose `PAYMENT_LINK`), stored hashed, bound to that booking (`bookingId`) and
  ending with its hold. M5 emits `payment.link_requested` (no token); M8's listener calls `paymentLink.emailLink()`,
  which creates the token (M1) and queues the email like account emails (body wiped once sent). The token never
  travels in an event, because events are written to the audit log.
- `GET /pay/:token` and `POST /pay/:token/checkout` (public): the booking summary (no passports), then Stripe
  Checkout through the same `checkoutFor()` as FR-PAY-01. Only the signed webhook confirms (FR-PAY-03); then the
  booking's links are used up. Expired holds, used, tampered and unknown tokens are refused with a clear message.
- `POST /bookings/:ref/extend-hold` (M4, staff): up to the M11 setting `paymentLinkHoldHours` (default 24, 1-72);
  unused links follow the hold.
- Tracking: `booking.paymentLinkSentAt` / `paymentLinkOpenedAt` on the staff booking page; audit events
  `payment.link_sent`, `payment.link_opened`, `booking.hold_extended`.

## Card form, demo mode (`CARD_PAYMENTS=demo`, the default)

BBTMS is a university project, so card payments need no real gateway. With `CARD_PAYMENTS=demo` the customer types
the card on our own page (the booking page and the pay-by-link page) and:

- `GET /payments/options` (public) tells the pages which card flow to show: `{ card: 'demo' | 'stripe' }`.
- `POST /payments/card { reference, cardholder, cardNumber, expiry, cvc }` (customer, own booking) and
  `POST /pay/:token/card` (payment link, no login) check the card (`cardDetailsSchema` in `@bb/shared`: Luhn, MM/YY,
  3 or 4 digit code; the server also refuses an expired card), then `src/adapters/demoCardGateway.js` "charges" it
  with the booking row locked. The payment is recorded like a gateway payment: one `PAYMENT` row, method `CARD`,
  `gatewayTxnId` `demo_pi_...`, `cardBrand` "Visa" and `cardLast4` "4242" (shown as "Visa •••• 4242"; a card
  refund copies them). The booking is confirmed in the same transaction.
- Test cards: any valid number works (4242 4242 4242 4242); 4000 0000 0000 0002 is declined and
  4000 0000 0000 9995 has insufficient funds (402, `CARD_DECLINED`, nothing recorded).
- The card number is never stored or logged; only the brand and the last 4 digits.
- Refunds of a demo payment go back through the demo gateway and complete at once (BR-05).
- `CARD_PAYMENTS=stripe` switches the pages back to Stripe Checkout (it needs the Stripe keys) and turns the card
  routes off (409 `NOT_DEMO`).

## Cash at a branch, confirmed with a code (`cashCode.js`, table `cash_request`)

For a customer who wants to pay cash. Staff recording cash themselves still use `POST /payments/office` (no code).

1. Customer, on `/bookings/:ref`, tab "Cash at a branch": `GET /payments/cash?reference=` lists the open branches
   (an agent's booking: only its own branch) and any waiting request. `POST /payments/cash { reference, branchId }`
   saves a WAITING request (choosing again replaces it; one WAITING per booking, partial unique index).
   `POST /payments/cash/cancel { reference }` goes back to choosing.
2. That branch's administrators get a **"Cash to collect" alert** on `/admin/alerts` (M11 listens to
   `payment.cash_requested`; the alert's `branchId` is the counter's branch; super admins see every branch). After
   taking the cash they press "Cash received" on the alert:
   `POST /payments/cash-requests/:id/code` returns a 6-digit code once. Only an HMAC of it is stored (keyed with
   `ENCRYPTION_KEY`, bound to the request). It works for 10 minutes, never past the hold, and for 5 tries; a new code
   replaces the old one. Another branch's staff get 403 `OTHER_BRANCH`.
3. The staff member types the code on the customer's screen: `POST /payments/cash/confirm { reference, cashCode }`.
   With the booking row locked: one CASH payment for the full total, receipt `CASH-000123`, recorded by the staff
   member who got the code; the request becomes PAID; the booking CONFIRMED. Wrong code: 400 with the tries left;
   then 409 `CODE_LOCKED`, `CODE_EXPIRED` or `NO_CODE`.
- The alert closes itself: handled by the staff member who took the cash when the code is accepted; by the system
  when the customer chooses another branch (a new alert opens there) or another way to pay, or the booking stops
  waiting for payment (paid by card, cancelled, expired), which also closes the waiting request.

## Payments page (`/agent/payments/received`)

`GET /payments?method=CARD|CASH|BANK_TRANSFER&branchId=&page=` (staff): money received, newest first, 50 a page,
with the count and total of every matching payment (not just the page), each with the booking,
customer, branch ("Online" for online bookings) and who recorded it. Branch staff see the payments of the bookings
they can see (as for refunds) plus the cash taken at their counter; a super admin sees all and can pick a branch.
The page filters All / Card / Cash and shows the total; cards show only "Visa •••• 4242".
- Audit events `payment.cash_requested`, `payment.cash_code_issued`, `payment.cash_cancelled`, `payment.received`.
  No event, log or API answer other than the staff member's own ever carries the code.
