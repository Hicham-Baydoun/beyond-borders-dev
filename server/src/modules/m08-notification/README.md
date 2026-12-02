# M8 Notification

**Purpose:** Building emails, the email outbox, sending and retrying.

**Requirements:** FR-NOT-01 to FR-NOT-04

**API resources:** (none - event listeners only)

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Built (KAN-56 to KAN-59)

- Outbox: `queue()` saves the email and tries at once; the M12 job `retry-emails` (every 10 minutes) tries again
  until 24 hours have passed, then the email is FAILED. Admins see the outbox at `/admin/emails` and press Resend
  (`GET /admin/emails`, `POST /admin/emails/:id/resend`).
- One email per event: a dedupe key (`receipt:<paymentId>`, `reminder:<bookingId>`...) is unique.
- Listeners (`listen()`, registered once by app.js): booking.confirmed (confirmation with invoice and itinerary
  attached), payment.received (receipt), booking.cancelled (notice with the refund), refund.completed,
  document.attached (link only, never the file). `sendDepartureReminders()` runs daily at 08:00 for departures
  3 days ahead.
- Account emails (confirmation, password links) still go straight through `lib/mailer.js` from M1.

## Review request after the trip (ENH-09, KAN-114)

- On `booking.completed` (FR-BKG-09, the day after the return): "How was your trip to <destination>?" with five
  star links to `/bookings/<ref>?rate=N#review` (the customer logs in; the clicked star is pre-selected). Dedupe key
  `review-request:<bookingId>`, so a second completion run sends nothing. None when the booking already has a review.
- M12 `review-reminders` (daily 08:30): one reminder 7 days after the request if there is still no review
  (`review-reminder:<bookingId>`), never more; requests older than 30 days are left alone.
- Setting `reviewEmails` (M11, `/admin/settings`): an administrator can turn both emails off.

## WhatsApp (ENH-12, KAN-117)

- A WhatsApp copy of four customer messages, for customers who opted in (`customer.whatsappOptIn`, at sign-up or
  `PUT /profile/whatsapp`): booking confirmed, payment link, departure reminder, new travel document. The email is
  always sent too.
- Same outbox, `channel = WHATSAPP`: the template name in `subject`, its parameters (JSON) in `bodyText`, a readable
  preview in `bodyHtml`. Same retries and dedupe keys (the email's key with `wa:` in front); not counted in
  `MAIL_DAILY_LIMIT`. Admins filter the outbox with `GET /admin/emails?channel=WHATSAPP`.
- Never a passport number, a date of birth or a file: names, references, trips, dates and links only.
- Each WhatsApp row keeps its `customerId`. Just before each try (and on Resend), M8 asks M1 (`whatsappContact`) for
  the customer's consent and phone number as they are now: an opt-out, a deleted account or a new number since
  queuing means nothing is sent (FAILED, with the reason). A number changed by staff turns the customer's WhatsApp
  off until they opt in again. Switched off on the site, waiting messages fail the same way.
- `GET /channels` (public): `{ whatsapp: true }` when it is on, so the sign-up page shows the checkbox.
- Meta setup, the four templates and the Render settings: [docs/operations/whatsapp.md](../../../../docs/operations/whatsapp.md).
