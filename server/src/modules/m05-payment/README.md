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
