// M10 Reports: turns HTTP requests into service calls.
const { handle } = require('../../lib/http');
const service = require('./service');
const { send } = require('./export');

module.exports = {
  occupancy: handle(async (req, res) => send(res, await service.occupancy(req.user, req.query), req.query.format, 'Occupancy')),
  agents: handle(async (req, res) => send(res, await service.sales(req.user, { ...req.query, groupBy: 'agent' }), req.query.format, 'Agents')),
  profit: handle(async (req, res) => {
    send(res, await service.profit(req.user, req.query), req.query.format, 'Profit');
  }),

  cancellations: handle(async (req, res) => {
    send(res, await service.cancellations(req.user, req.query), req.query.format, 'Cancellations');
  }),

  sales: handle(async (req, res) => {
    send(res, await service.sales(req.user, req.query), req.query.format, 'Sales');
  }),

  overview: handle(async (req, res) => {
    res.json(await service.overview(req.user, req.query));
  }),
};
