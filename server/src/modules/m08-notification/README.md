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
