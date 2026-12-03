// M7 Customers routes. Mounted under /api/v1. /customers: agents and administrators only; customers get 403.
// Branch staff see their own branch's customers only (others are 404); super admins see every customer.
// /profile/travelers (ENH-07): a customer's own saved travelers.
const express = require('express');
const { customerBranchSchema, customerCreateSchema, customerSearchSchema, customerUpdateSchema, savedTravelerCreateSchema, savedTravelerUpdateSchema } = require('@bb/shared');
const { Roles, requireRole } = require('../../middleware/auth');
const validate = require('../../middleware/validate');
const controller = require('./controller');

const router = express.Router();
// ENH-08 (KAN-113): the customer's saved trips (savedTrips.js). Customers only, except the email's stop link.
require('./savedTrips').routes(router);
const staff = requireRole(Roles.AGENT, Roles.ADMINISTRATOR);
const customer = requireRole(Roles.CUSTOMER);

router.get('/customers', staff, validate({ query: customerSearchSchema }), controller.search);
router.post('/customers', staff, validate({ body: customerCreateSchema }), controller.create);
router.get('/customers/:id', staff, validate.id, controller.get);
router.patch('/customers/:id', staff, validate.id, validate({ body: customerUpdateSchema }), controller.update);
// Head office moves a customer to another branch (or to none: head office only).
router.put('/customers/:id/branch', requireRole(Roles.SUPER_ADMIN), validate.id, validate({ body: customerBranchSchema }), controller.setBranch);

// ENH-07 (KAN-112): saved travelers. Customers manage their own (passports masked); staff see a customer's on the
// record (same branch rule as the record) and pick them in a phone booking.
router.get('/profile/travelers', customer, controller.listSaved);
router.post('/profile/travelers', customer, validate({ body: savedTravelerCreateSchema }), controller.addSaved);
router.patch('/profile/travelers/:id', customer, validate.id, validate({ body: savedTravelerUpdateSchema }), controller.updateSaved);
router.delete('/profile/travelers/:id', customer, validate.id, controller.removeSaved);
router.get('/customers/:id/saved-travelers', staff, validate.id, controller.savedOfCustomer);

// The tag list is shared by every branch: only super admins add, rename or delete tags.
require('./staffNotes')(router, staff, requireRole(Roles.SUPER_ADMIN));

module.exports = router;
