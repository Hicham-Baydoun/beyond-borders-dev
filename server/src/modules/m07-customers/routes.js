// M7 Customers routes. Mounted under /api/v1. Agents and administrators only; customers get 403.
const express = require('express');
const { customerCreateSchema, customerSearchSchema, customerUpdateSchema } = require('@bb/shared');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
// ENH-08 (KAN-113): the customer's saved trips (savedTrips.js). Customers only, except the email's stop link.
require('./savedTrips').routes(router);
const staff = requireRole(Roles.AGENT, Roles.ADMINISTRATOR);

router.get('/customers', staff, validate({ query: customerSearchSchema }), controller.search);
router.post('/customers', staff, validate({ body: customerCreateSchema }), controller.create);
router.get('/customers/:id', staff, validate.id, controller.get);
router.patch('/customers/:id', staff, validate.id, validate({ body: customerUpdateSchema }), controller.update);

require('./staffNotes')(router, staff, requireRole(Roles.ADMINISTRATOR));

module.exports = router;
