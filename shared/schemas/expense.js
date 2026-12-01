// Branch expense schemas (BRN-05, M11), used by the server routes and the admin expenses page.
// A branch administrator's form has no branch field (the server uses their own branch); a super admin picks one.
const { z } = require('zod');
const { moneySchema } = require('./catalog');

const EXPENSE_CATEGORIES = [
  { value: 'RENT', label: 'Rent' },
  { value: 'SALARIES', label: 'Salaries' },
  { value: 'UTILITIES', label: 'Utilities' },
  { value: 'MARKETING', label: 'Marketing' },
  { value: 'OTHER', label: 'Other costs' },
];

const month = z.string({ required_error: 'Choose the month.' }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Choose the month, for example 2027-03.');
const branchId = z.preprocess(
  (v) => (v === '' || v === null ? undefined : v),
  z.coerce.number({ invalid_type_error: 'Choose the branch.' }).int().positive('Choose the branch.').optional(),
);

const expense = z.object({
  branchId,
  month,
  category: z.enum(EXPENSE_CATEGORIES.map((c) => c.value), { errorMap: () => ({ message: 'Choose a category.' }) }),
  amount: moneySchema('Enter an amount greater than 0.'),
  note: z.preprocess((v) => (v === '' ? undefined : v), z.string().trim().max(200, 'Keep the note under 200 characters.').optional()),
});

const expenseUpdate = expense
  .omit({ branchId: true })
  .partial()
  .refine((v) => Object.values(v).some((x) => x !== undefined), 'Change something, then save.');

const expenseQuery = z
  .object({ branchId, from: month.optional(), to: month.optional() })
  .refine((v) => !v.from || !v.to || v.from <= v.to, { path: ['to'], message: 'The last month must be after the first.' });

module.exports = { expenseSchema: expense, expenseUpdateSchema: expenseUpdate, expenseQuerySchema: expenseQuery, EXPENSE_CATEGORIES };
