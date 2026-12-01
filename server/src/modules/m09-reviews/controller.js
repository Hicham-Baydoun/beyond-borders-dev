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
  forPackage: handle(async (req, res) => {
    const id = Number(req.params.id);
    const [reviews, summary] = await Promise.all([service.listForPackage(id), service.summaryFor(id)]);
    res.json({ reviews, ...summary });
  }),
};
