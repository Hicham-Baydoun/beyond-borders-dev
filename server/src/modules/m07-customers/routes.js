// M7 Customers routes. Mounted under /api/v1. Agents and administrators only; customers get 403.
// Branch staff see their own branch's customers only (others are 404); super admins see every customer.
const express = require('express');
const { customerBranchSchema, customerCreateSchema, customerSearchSchema, customerUpdateSchema } = require('@bb/shared');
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
// Head office moves a customer to another branch (or to none: head office only).
router.put('/customers/:id/branch', requireRole(Roles.SUPER_ADMIN), validate.id, validate({ body: customerBranchSchema }), controller.setBranch);

// The tag list is shared by every branch: only super admins add, rename or delete tags.
require('./staffNotes')(router, staff, requireRole(Roles.SUPER_ADMIN));

module.exports = router;
