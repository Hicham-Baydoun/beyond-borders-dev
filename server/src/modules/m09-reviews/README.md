# M9 Reviews

**Purpose:** Ratings and comments, hiding reviews, average rating.

**Requirements:** FR-REV-01, FR-REV-02; BR-06

**API resources:** /reviews

See SRS Section 5.4 (Table 7, Table 9) for the calls and events of this module.

## Agency replies (ENH-10, KAN-115)

- `review.reply` (up to 1,000 characters), `repliedAt`, `repliedByStaffId`. `PUT /reviews/:id/reply` (administrators)
  writes the first reply and every edit. A hidden review cannot be replied to, and hides its reply with it (only
  visible reviews ever leave this module for visitors).
- The first reply emits `review.replied`: M8 emails the customer once (dedupe key `review-reply:<reviewId>`). An edit
  emits `review.reply_edited`, which only goes to the audit log.
- Pages: "Reply" / "Edit reply" with a preview on `/admin/reviews`; the trip page and the customer's own review show
  it as "Reply from Beyond Borders".
