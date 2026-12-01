// Catalog schemas (M2), used by the server routes and the admin forms.
// Rules that need the clock (a departure date in the future) are checked again by the server.
const { z } = require('zod');

// 'YYYY-MM-DD', a real calendar date. Dates are stored as DATE, so there is no time zone involved.
const isoDate = (required) =>
  z
    .string({ required_error: required })
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, required)
    .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), required);

// Money as a string with at most 2 decimals ("540" or "540.00"), never a float. Prisma stores Decimal(10,2).
const MONEY = /^\d{1,8}(\.\d{1,2})?$/;
const money = (positiveMsg) =>
  z.preprocess(
    (v) => (typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : v),
    z
      .string({ required_error: positiveMsg, invalid_type_error: positiveMsg })
      .regex(MONEY, positiveMsg)
      .refine((v) => !MONEY.test(v) || Number(v) > 0, positiveMsg), // one message, not two
  );

const text = (msg, max) => z.string({ required_error: msg }).trim().min(1, msg).max(max);
const id = (msg) => z.coerce.number({ invalid_type_error: msg }).int(msg).positive(msg);
const someField = (schema, msg) => schema.partial().refine((v) => Object.values(v).some((x) => x !== undefined), msg);

// FR-CAT-01
const destination = z.object({
  name: text('Name is required.', 120),
  country: text('Country is required.', 80),
  description: text('Description is required.', 2000),
});

// An amount that may be empty (null) or 0, as a 2-decimal string.
const optionalMoney = (msg) =>
  z.preprocess(
    (v) => (v === '' || v === undefined || v === null ? null : typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : v),
    z.string({ invalid_type_error: msg }).regex(MONEY, msg).nullable(),
  );

// ENH-02 (KAN-107): a child (2-11) or infant (under 2) rate, as a whole percentage of the adult price.
// Empty = no such rate: the traveler pays the adult price.
const percentOfAdult = (label) => {
  const msg = `Enter the ${label} price as a percentage of the adult price, from 0 to 100, or leave it empty.`;
  return z.preprocess(
    (v) => (v === undefined || v === null || (typeof v === 'string' && v.trim() === '') ? null : typeof v === 'string' ? Number(v.trim()) : v),
    z.number({ invalid_type_error: msg }).int(msg).min(0, msg).max(100, msg).nullable(),
  );
};

// FR-CAT-02
const packageFields = z.object({
  destinationId: id('Choose a destination.'),
  title: text('Title is required.', 160),
  description: text('Description is required.', 4000),
  durationDays: z.coerce
    .number({ invalid_type_error: 'Duration must be at least 1 day.' })
    .int('Duration must be a whole number of days.')
    .min(1, 'Duration must be at least 1 day.')
    .max(60, 'Duration can be at most 60 days.'),
  pricePerPerson: money('Price must be greater than 0.'),
  includedServices: text('List the included services.', 1000),
  // ENH-03 (KAN-108): the extra for a single room, per room. Empty: single rooms are not offered. 0 is allowed.
  singleSupplement: optionalMoney('Enter the single room supplement in dollars, for example 180, or leave it empty.').optional(),
  childPercent: percentOfAdult('child').optional(),
  infantPercent: percentOfAdult('infant').optional(),
});

// FR-CAT-03. "In the future" is checked by the server against the staging clock.
const RETURN_AFTER = 'The return date must be after the departure date.';
const places = z.coerce
  .number({ invalid_type_error: 'Places must be at least 1.' })
  .int('Places must be a whole number.')
  .min(1, 'Places must be at least 1.')
  .max(500, 'Places can be at most 500.');
// BRN-03: what one traveler costs the agency on this departure (staff only). Empty = not entered yet; 0 is allowed.
const COST_MSG = 'Enter the cost per traveler in dollars, for example 480 or 480.50, or leave it empty.';
const costPerPerson = z.preprocess(
  (v) => (v === '' || v === undefined ? null : typeof v === 'number' ? String(v) : typeof v === 'string' ? v.trim() : v),
  z.string({ invalid_type_error: COST_MSG }).regex(MONEY, COST_MSG).nullable(),
);
const departure = z
  .object({ departureDate: isoDate('Enter the departure date.'), returnDate: isoDate('Enter the return date.'), totalPlaces: places, costPerPerson: costPerPerson.optional() })
  .refine((v) => v.returnDate > v.departureDate, { message: RETURN_AFTER, path: ['returnDate'] });
const departureUpdate = z
  .object({
    departureDate: isoDate('Enter the departure date.').optional(),
    returnDate: isoDate('Enter the return date.').optional(),
    totalPlaces: places.optional(),
    costPerPerson: costPerPerson.optional(),
  })
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Change a date, the places or the cost, then save.');

// FR-CAT-04 (BR-01). SEASONAL_PRICE: value is the price per person. DISCOUNT: value is a percentage.
const PROMOTION_TYPES = ['SEASONAL_PRICE', 'DISCOUNT'];
const promotion = z
  .object({
    name: text('Name is required.', 80),
    type: z.enum(PROMOTION_TYPES, { errorMap: () => ({ message: 'Choose Seasonal price or Discount.' }) }),
    value: money('Enter a value greater than 0.'),
    startDate: isoDate('Enter the start date.'),
    endDate: isoDate('Enter the end date.'),
  })
  .refine((v) => v.endDate >= v.startDate, { message: 'The end date must be on or after the start date.', path: ['endDate'] })
  .refine((v) => v.type !== 'DISCOUNT' || (Number(v.value) >= 1 && Number(v.value) <= 100), {
    message: 'A discount must be between 1 and 100%.',
    path: ['value'],
  });

// ENH-04 (KAN-109): an optional extra sold with the package. Its price is per traveler or once per booking.
const EXTRA_UNITS = ['PERSON', 'BOOKING'];
const extraFields = z.object({
  name: text('Name the extra, for example "Travel insurance".', 80),
  price: money('Enter a price greater than 0.'),
  per: z.enum(EXTRA_UNITS, { errorMap: () => ({ message: 'Choose per traveler or per booking.' }) }),
  refundable: z.boolean({ invalid_type_error: 'Say whether the extra is refunded when the booking is cancelled.' }).default(true),
});
const extraUpdate = extraFields
  .extend({ active: z.boolean() })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Change a field, then save.');

// ENH-05 (KAN-110): a promo code. Codes are letters, digits and dashes, stored upper-case.
const PROMO_KINDS = ['PERCENT', 'AMOUNT'];
const promoCodeText = z
  .string({ required_error: 'Enter the code.' })
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9-]{3,30}$/, 'A code has 3 to 30 letters, digits or dashes, for example SUMMER10.');
const optionalCount = (msg) =>
  z.preprocess((v) => (v === '' || v === undefined || v === null ? null : Number(v)), z.number({ invalid_type_error: msg }).int(msg).min(1, msg).nullable()).optional();
const promoCode = z
  .object({
    code: promoCodeText,
    kind: z.enum(PROMO_KINDS, { errorMap: () => ({ message: 'Choose a percentage or a fixed amount.' }) }),
    value: money('Enter a value greater than 0.'),
    validFrom: isoDate('Enter the first day the code works.'),
    validTo: isoDate('Enter the last day the code works.'),
    maxUses: optionalCount('Enter how many bookings may use the code in total (1 or more), or leave it empty.'),
    maxPerCustomer: optionalCount('Enter how many times one customer may use it (1 or more), or leave it empty.'),
    packageIds: z.array(z.coerce.number().int().positive()).max(200).default([]),
  })
  .refine((v) => v.validTo >= v.validFrom, { message: 'The last day must be on or after the first day.', path: ['validTo'] })
  .refine((v) => v.kind !== 'PERCENT' || Number(v.value) <= 100, { message: 'A percentage can be at most 100.', path: ['value'] });

module.exports = {
  promoCodeSchema: promoCode,
  promoCodeTextSchema: promoCodeText,
  PROMO_KINDS,
  extraSchema: extraFields,
  extraUpdateSchema: extraUpdate,
  EXTRA_UNITS,
  destinationSchema: destination,
  destinationUpdateSchema: someField(destination, 'Change a field, then save.'),
  packageSchema: packageFields,
  packageUpdateSchema: someField(packageFields, 'Change a field, then save.'),
  departureSchema: departure,
  departureUpdateSchema: departureUpdate,
  promotionSchema: promotion,
  PROMOTION_TYPES,
  RETURN_AFTER,
  isoDateSchema: isoDate,
  moneySchema: money,
};
