// M11 request schemas.
const { z } = require('zod');
const { isoDateSchema } = require('@bb/shared');

const isoDate = (field) =>
  z.string({ required_error: `Enter the ${field}.` }).datetime({ offset: true, message: `Enter the ${field} as a date and time.` });

const maintenanceCreate = z.object({
  startsAt: isoDate('start time'),
  endsAt: isoDate('end time'),
  message: z
    .string({ required_error: 'Write the message people will see.' })
    .trim()
    .min(10, 'Write a message of at least 10 characters that says what will be unavailable.')
    .max(300, 'Keep the message under 300 characters.'),
});

const maintenanceActual = z.object({ actualStart: isoDate('actual start time'), actualEnd: isoDate('actual end time') });

// FR-ADM-02 filters. Dates are agency calendar days, both ends included.
const day = isoDateSchema('Use a date like 2027-03-01.');
const auditQuery = z
  .object({
    actor: z.string().trim().max(120).optional(),
    action: z.string().trim().max(60).optional(),
    entity: z.string().trim().max(30).optional(),
    entityId: z.string().trim().max(40).optional(),
    from: day.optional(),
    to: day.optional(),
    page: z.coerce.number().int().min(1).max(100000).default(1),
  })
  .refine((v) => !v.from || !v.to || v.to >= v.from, { path: ['to'], message: 'The end date must be after the start date.' });

// ALERT-01: which alerts to list.
const alertQuery = z.object({ status: z.enum(['open', 'handled', 'all']).optional() });

module.exports = {
  alertQuery,
  auditQuery,
  maintenanceCreate,
  maintenanceActual,
};
