// M7 Customers: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
const service = require('./service');

module.exports = {
  search: handle(async (req, res) => {
    const customers = await service.search(req.user, req.query.search, req.query.tagId);
    res.json({ customers, message: customers.length ? undefined : 'No customer found.' });
  }),

  create: handle(async (req, res) => {
    const { customer, emailSent } = await service.create(req.body, actor(req));
    res.status(201).json({
      customer,
      emailSent,
      message: emailSent
        ? `${customer.fullName} is saved. They will get an email to choose a password (valid for 72 hours).`
        : `${customer.fullName} is saved, but the email could not be sent. They can use "Forgot password?" later.`,
    });
  }),

  get: handle(async (req, res) => {
    res.json({ customer: await service.get(req.user, req.params.id) });
  }),

  setBranch: handle(async (req, res) => {
    const customer = await service.setBranch(req.params.id, req.body.branchId, actor(req));
    res.json({ customer, message: customer.branch ? `${customer.fullName} now belongs to ${customer.branch.name}.` : `${customer.fullName} is now head office's only.` });
  }),

  update: handle(async (req, res) => {
    res.json({ customer: await service.update(req.params.id, req.body, actor(req)), message: 'Customer details saved.' });
  }),
};
