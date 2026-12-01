// M9 Reviews: turns HTTP requests into service calls.
const { handle } = require('../../lib/http');
const service = require('./service');

module.exports = {
  create: handle(async (req, res) => {
    res.status(201).json({ review: await service.create(req.user, req.body), message: 'Thank you for your review.' });
  }),
  forBooking: handle(async (req, res) => {
    res.json(await service.forBooking(req.params.ref, req.user));
  }),
  moderation: handle(async (req, res) => {
    res.json({ reviews: await service.listForModeration(req.query) });
  }),
  setHidden: handle(async (req, res) => {
    const review = await service.setHidden(Number(req.params.id), req.body.hidden, req.user);
    res.json({ review, message: review.hidden ? 'The review is hidden.' : 'The review is visible again.' });
  }),
  reply: handle(async (req, res) => {
    const { first, ...review } = await service.reply(Number(req.params.id), req.body.reply, req.user);
    res.json({ review, message: first ? 'Reply published. The customer is told by email.' : 'Reply updated.' });
  }),
  forPackage: handle(async (req, res) => {
    const id = Number(req.params.id);
    const [reviews, summary] = await Promise.all([service.listForPackage(id), service.summaryFor(id)]);
    res.json({ reviews, ...summary });
  }),
};
