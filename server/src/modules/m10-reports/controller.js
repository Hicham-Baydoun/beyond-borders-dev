// M10 Reports: turns HTTP requests into service calls.
const { handle } = require('../../lib/http');
const service = require('./service');

module.exports = {
  cancellations: handle(async (req, res) => {
    res.json({ report: await service.cancellations(req.user, req.query) });
  }),

  sales: handle(async (req, res) => {
    res.json({ report: await service.sales(req.user, req.query) });
  }),

  overview: handle(async (req, res) => {
    res.json(await service.overview(req.user, req.query));
  }),
};
