// Cancellation policy schema (FR-ADM-04, SRS Table 20), used by the server route and the admin editor.
// A policy is a list of day ranges before departure, each with a refund percentage. Together the ranges must cover
// every day from 0 upward exactly once: no gaps, no overlaps, the last one open-ended.
const { z } = require('zod');

const isBlank = (v) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');
const toNumber = (v) => (typeof v === 'string' ? Number(v.trim()) : v);
const requiredNumber = (schema) => z.preprocess((v) => (isBlank(v) ? undefined : toNumber(v)), schema);

const rule = z.object({
  minDaysBefore: requiredNumber(
    z
      .number({ required_error: 'Enter a number of days.', invalid_type_error: 'Enter a number of days.' })
      .int('Use whole days.')
      .min(0, 'Days cannot be negative.'),
  ),
  // null (or empty) = "and more"
  maxDaysBefore: z.preprocess(
    (v) => (isBlank(v) ? null : toNumber(v)),
    z
      .number({ invalid_type_error: 'Enter a number of days, or leave it empty for "and more".' })
      .int('Use whole days.')
      .min(0, 'Days cannot be negative.')
      .nullable(),
  ),
  refundPercent: requiredNumber(
    z
      .number({ required_error: 'Enter the refund percentage.', invalid_type_error: 'Enter the refund percentage.' })
      .int('Use a whole percentage.')
      .min(0, 'The refund must be between 0% and 100%.')
      .max(100, 'The refund must be between 0% and 100%.'),
  ),
});

const MSG = {
  order: 'In each line the "to" day must be on or after the "from" day.',
  overlap: 'The day ranges cannot overlap.',
  gap: 'The day ranges must cover every day from 0 upward, with no gaps.',
  open: 'The longest range must have no end ("and more"), so every booking is covered.',
};

const cancellationPolicy = z.object({
  rules: z
    .array(rule, { required_error: 'Add at least one rule.' })
    .min(1, 'Add at least one rule.')
    .max(20, 'Use at most 20 rules.')
    .superRefine((rules, ctx) => {
      if (!rules.length) return undefined; // "Add at least one rule." is already reported
      const issue = (message, i) => ctx.addIssue({ code: 'custom', message, path: i === undefined ? [] : [i] });
      rules.forEach((r, i) => r.maxDaysBefore !== null && r.maxDaysBefore < r.minDaysBefore && issue(MSG.order, i));
      const sorted = [...rules].sort((a, b) => a.minDaysBefore - b.minDaysBefore);
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        if (prev.maxDaysBefore === null || sorted[i].minDaysBefore <= prev.maxDaysBefore) return issue(MSG.overlap);
        if (sorted[i].minDaysBefore !== prev.maxDaysBefore + 1) return issue(MSG.gap);
      }
      if (sorted[0].minDaysBefore !== 0) return issue(MSG.gap);
      if (sorted[sorted.length - 1].maxDaysBefore !== null) return issue(MSG.open);
      return undefined;
    }),
});

module.exports = { cancellationPolicySchema: cancellationPolicy, POLICY_MSG: MSG };
