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
