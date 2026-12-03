// Customer record schemas (M7), used by the server routes and the agent's customer form.
// Same name, email and phone rules as public registration (FR-ACC-01); no password: the customer
// chooses one through the emailed link (FR-CUS-01).
const { z } = require('zod');
const { registerSchema } = require('./auth');
const { travelerSchema } = require('./booking');

const details = registerSchema.pick({ fullName: true, email: true, phone: true });

// The customer's branch, chosen by head office: a branch id, or none (null or '': head office only). Branch staff
// never send it: their new customers always join their own branch.
const branchId = z.preprocess(
  (v) => (v === '' || v === null ? null : v === undefined ? undefined : Number(v)),
  z.number({ invalid_type_error: 'Choose a branch.' }).int('Choose a branch.').positive('Choose a branch.').nullable(),
);

const customerCreate = details.extend({ branchId: branchId.optional() });

const customerUpdate = details
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Change the name, email or phone, then save.');

// PUT /customers/:id/branch (super admins).
const customerBranch = z.object({
  branchId: z.preprocess(
    (v) => (v === '' ? null : v === null || v === undefined ? v : Number(v)),
    z.number({ required_error: 'Choose a branch, or head office only.', invalid_type_error: 'Choose a branch.' }).int('Choose a branch.').positive('Choose a branch.').nullable(),
  ),
});

// FR-CUS-02: name, email or phone, as typed.
const customerSearch = z.object({
  tagId: z.coerce.number().int().positive().optional(),
  search: z.string().trim().max(120).optional().default(''),
});

// ENH-07 (KAN-112): a saved traveler, added on the profile page. Same rules as a booking's traveler.
const MAX_SAVED_TRAVELERS = 20;
const savedTravelerCreate = travelerSchema;
// Editing: an empty passport number keeps the saved one (the customer only sees its last 3 characters).
const savedTravelerUpdate = travelerSchema.extend({
  passportNo: z.preprocess((v) => (v === '' || v === null ? undefined : v), travelerSchema.shape.passportNo.optional()),
});

module.exports = {
  MAX_SAVED_TRAVELERS,
  savedTravelerCreateSchema: savedTravelerCreate,
  savedTravelerUpdateSchema: savedTravelerUpdate,
  customerCreateSchema: customerCreate,
  customerUpdateSchema: customerUpdate,
  customerSearchSchema: customerSearch,
  customerBranchSchema: customerBranch,
};
