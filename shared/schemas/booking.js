// Booking schemas (M4), used by the server routes and the booking form.
// Rules that need the clock or the departure (date of birth not in the future, passport valid until the
// return date, places left) are checked by the server.
const { z } = require('zod');
const { isoDateSchema } = require('./catalog');
const { MAX_ROOMS, ROOM_TYPES } = require('../rooms');

// ENH-05 (KAN-110): "Have a code?" Empty means no code. Case does not matter.
const promoCodeField = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().trim().toUpperCase().max(30, 'Check the code: it has at most 30 characters.').optional(),
);

const MAX_TRAVELERS = 9;
const TRAVELER_COUNT = `A booking must have between 1 and ${MAX_TRAVELERS} travelers.`;

// Stored upper-case without spaces (lib/passport.js does the same), 5 to 20 letters or digits.
const passportNo = z.preprocess(
  (v) => (typeof v === 'string' ? v.replace(/\s+/g, '').toUpperCase() : v),
  z
    .string({ required_error: 'Passport number is required.' })
    .min(1, 'Passport number is required.')
    .regex(/^[A-Z0-9]{5,20}$/, 'Enter the passport number: 5 to 20 letters or digits.'),
);

const traveler = z.object({
  fullName: z.string({ required_error: 'Full name is required.' }).trim().min(2, 'Full name is required.').max(120),
  dateOfBirth: isoDateSchema('Date of birth is required.'),
  passportNo,
  passportExpiry: isoDateSchema('Passport expiry date is required.'),
});

// ENH-03 (KAN-108): the rooms, each with the travelers (by their position in `travelers`) who sleep in it.
// Optional: without it the server chooses (shared/rooms.js defaultRooms). Who fits where is checked by the server.
const room = z.object({
  type: z.enum(ROOM_TYPES, { errorMap: () => ({ message: 'Choose a double, twin or single room.' }) }),
  travelers: z.array(z.number().int().min(0)).max(MAX_TRAVELERS),
});

// ENH-07 (KAN-112): a traveler picked from the customer's saved travelers carries savedTravelerId. Its passport
// number may then be left empty: the server uses the saved one (a customer only ever sees its last 3 characters).
const blankToUndefined = (schema) => z.preprocess((v) => (v === '' || v === null ? undefined : v), schema);
const PASSPORT_REQUIRED = 'Passport number is required.';
const bookingTraveler = traveler
  .extend({
    passportNo: blankToUndefined(passportNo.optional()),
    savedTravelerId: blankToUndefined(z.coerce.number().int().positive().optional()),
  })
  .superRefine((t, ctx) => {
    if (!t.passportNo && !t.savedTravelerId) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['passportNo'], message: PASSPORT_REQUIRED });
  });

// FR-BKG-01
const bookingCreate = z.object({
  departureId: z.coerce.number({ invalid_type_error: 'Choose a departure.' }).int().positive('Choose a departure.'),
  travelers: z
    .array(bookingTraveler, { required_error: TRAVELER_COUNT })
    .min(1, TRAVELER_COUNT)
    .max(MAX_TRAVELERS, TRAVELER_COUNT)
    .refine((list) => {
      const ids = list.map((t) => t.savedTravelerId).filter(Boolean);
      return new Set(ids).size === ids.length;
    }, 'The same saved traveler is chosen twice. Choose each person once.'),
  // ENH-07: "Save these travelers for next time".
  saveTravelers: z.boolean().optional(),
  rooms: z.array(room).max(MAX_ROOMS, `A booking can have at most ${MAX_ROOMS} rooms.`).optional(),
  // ENH-04 (KAN-109): the ids of the package's extras the customer ticked.
  extras: z.array(z.coerce.number().int().positive()).max(20).optional(),
  promoCode: promoCodeField,
});

// ENH-05: the booking form's live price. Travelers may be half typed: only the dates of birth (and names, for room
// messages) are read.
const bookingQuote = z.object({
  departureId: z.coerce.number({ invalid_type_error: 'Choose a departure.' }).int().positive('Choose a departure.'),
  customerId: z.coerce.number().int().positive().optional(),
  travelers: z
    .array(z.object({ fullName: z.string().max(120).optional(), dateOfBirth: z.string().max(10).optional() }).passthrough())
    .min(1, TRAVELER_COUNT)
    .max(MAX_TRAVELERS, TRAVELER_COUNT),
  rooms: z.array(room).max(MAX_ROOMS).optional(),
  extras: z.array(z.coerce.number().int().positive()).max(20).optional(),
  promoCode: promoCodeField,
});

// ENH-01 (KAN-106): join the waiting list of a full departure.
const WAITLIST_COUNT = `Enter how many travelers need places, from 1 to ${MAX_TRAVELERS}.`;
const waitlistJoin = z.object({
  departureId: z.coerce.number({ invalid_type_error: 'Choose a departure.' }).int().positive('Choose a departure.'),
  travelers: z.coerce.number({ invalid_type_error: WAITLIST_COUNT }).int(WAITLIST_COUNT).min(1, WAITLIST_COUNT).max(MAX_TRAVELERS, WAITLIST_COUNT),
});

// FR-BKG-07: an agent books for a customer they chose. Same checks as online.
const agentBookingCreate = bookingCreate.extend({
  customerId: z.coerce.number({ invalid_type_error: 'Choose the customer.' }).int().positive('Choose the customer.'),
  // BRN-01: only a super admin sends it (head office has no branch); everyone else books for their own branch.
  branchId: z.preprocess((v) => (v === '' || v === null ? undefined : v), z.coerce.number({ invalid_type_error: 'Choose the branch.' }).int().positive('Choose the branch.').optional()),
});

// FR-BKG-05: the same travelers (by id) with corrected details. The count can't change.
const travelerChange = z.object({
  travelers: z
    .array(traveler.extend({ id: z.coerce.number().int().positive() }), { required_error: TRAVELER_COUNT })
    .min(1, TRAVELER_COUNT)
    .max(MAX_TRAVELERS, TRAVELER_COUNT),
});

// FR-BKG-06: the reason is kept on the booking and on the refund record (FR-PAY-06).
const CANCEL_REASON = 'Write a short reason for the cancellation, for example "Change of plans".';
const bookingCancel = z.object({
  reason: z.string({ required_error: CANCEL_REASON }).trim().min(3, CANCEL_REASON).max(300, 'Keep the reason under 300 characters.'),
});

// FR-BKG-04: 6 characters, from an alphabet without 0/O and 1/I/L.
const reference = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{6}$/, 'A booking reference has 6 letters or digits, for example K7P2QX.');

module.exports = {
  travelerSchema: traveler,
  bookingCreateSchema: bookingCreate,
  bookingQuoteSchema: bookingQuote,
  waitlistJoinSchema: waitlistJoin,
  agentBookingCreateSchema: agentBookingCreate,
  travelerChangeSchema: travelerChange,
  bookingCancelSchema: bookingCancel,
  bookingReferenceSchema: reference,
  MAX_TRAVELERS,
  TRAVELER_COUNT,
};
