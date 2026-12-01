// Review schema (M9, FR-REV-01), used by the server route and the customer's review form.
const { z } = require('zod');
const { bookingReferenceSchema } = require('./booking');

const REVIEW_MAX = 1000;
const reviewCreate = z.object({
  reference: bookingReferenceSchema,
  rating: z.coerce
    .number({ invalid_type_error: 'Rating must be from 1 to 5.' })
    .int('Rating must be from 1 to 5.')
    .min(1, 'Rating must be from 1 to 5.')
    .max(5, 'Rating must be from 1 to 5.'),
  comment: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().trim().max(REVIEW_MAX, `The comment can have at most ${REVIEW_MAX.toLocaleString('en-US')} characters.`).optional(),
  ),
});

// FR-REV-02: an administrator hides or shows a review again (never deletes it).
const reviewVisibility = z.object({ hidden: z.boolean({ required_error: 'Say whether the review is hidden.', invalid_type_error: 'Say whether the review is hidden.' }) });
const reviewListQuery = z.object({ hidden: z.enum(['true', 'false']).optional() });

// ENH-10 (KAN-115): the agency's public reply under a review.
const reviewReply = z.object({
  reply: z
    .string({ required_error: 'Write the reply.' })
    .trim()
    .min(1, 'Write the reply.')
    .max(REVIEW_MAX, `The reply can have at most ${REVIEW_MAX.toLocaleString('en-US')} characters.`),
});

module.exports = { reviewReplySchema: reviewReply, reviewCreateSchema: reviewCreate, reviewVisibilitySchema: reviewVisibility, reviewListQuerySchema: reviewListQuery, REVIEW_MAX };
