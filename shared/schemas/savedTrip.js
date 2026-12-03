// ENH-08 (KAN-113) saved trips (M7): the alerts switch on the Saved trips page, and the "Stop alerts" link from an
// alert email (no login: the signed link is the proof).
const { z } = require('zod');

const savedTripAlertsSchema = z.object({
  alerts: z.boolean({ required_error: 'Say whether you want alerts for this trip.', invalid_type_error: 'Say whether you want alerts for this trip.' }),
});

const LINK_MSG = 'This link is not complete. Open it again from the email, or turn alerts off on your Saved trips page.';
const savedTripStopAlertsSchema = z.object({
  id: z.coerce.number({ invalid_type_error: LINK_MSG }).int(LINK_MSG).positive(LINK_MSG),
  // An HMAC-SHA256 in base64url: 43 characters.
  token: z.string({ required_error: LINK_MSG, invalid_type_error: LINK_MSG }).regex(/^[A-Za-z0-9_-]{43}$/, LINK_MSG),
});

module.exports = { savedTripAlertsSchema, savedTripStopAlertsSchema };
