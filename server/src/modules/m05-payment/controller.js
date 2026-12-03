// M5 Payment: turns HTTP requests into service calls.
const env = require('../../config/env');
const { handle, actor } = require('../../lib/http');
const service = require('./service');
const paymentLink = require('./paymentLink');
const cashCode = require('./cashCode');

const clockTime = (date) => new Date(date).toLocaleTimeString('en-GB', { timeZone: env.TIME_ZONE, hour: '2-digit', minute: '2-digit' });

module.exports = {
  // KAN-101: send a failed card refund again.
  retryRefund: handle(async (req, res) => {
    const refund = await service.retryCardRefund(req.params.id, actor(req));
    const message = refund.refundStatus === 'COMPLETED' ? 'The refund went through.' : refund.transactionId ? 'The refund was sent; the payment provider will confirm it.' : 'The refund failed again. Check the card with the customer.';
    res.json({ refund, message });
  }),
  sendLink: handle(async (req, res) => {
    const r = await paymentLink.send(actor(req), req.body.reference);
    res.status(201).json({ ...r, message: `The payment link was emailed to ${r.sentTo}. It works until the hold ends.` });
  }),
  openLink: handle(async (req, res) => {
    res.json({ booking: await paymentLink.open(req.params.token) });
  }),
  linkCheckout: handle(async (req, res) => {
    res.json(await paymentLink.checkout(req.params.token));
  }),
  linkCard: handle(async (req, res) => {
    const r = await paymentLink.payByCard(req.params.token, req.body);
    res.status(201).json({ ...r, message: 'Payment received. The booking is confirmed.' });
  }),

  // Cash at a branch: the customer's side.
  cashOptions: handle(async (req, res) => {
    res.json(await cashCode.forCustomer(req.user, req.query.reference));
  }),
  requestCash: handle(async (req, res) => {
    const request = await cashCode.request(req.user, req.body);
    res.status(201).json({ request, message: `Pay at the counter of ${request.branch.name}. The staff will type a code here to confirm.` });
  }),
  cancelCash: handle(async (req, res) => {
    res.json(await cashCode.cancel(req.user, req.body.reference));
  }),
  confirmCash: handle(async (req, res) => {
    const r = await cashCode.confirm(req.user, req.body);
    res.status(201).json({ ...r, message: `Cash received at ${r.branch}. Booking ${req.body.reference} is confirmed.` });
  }),
  // The staff Payments page: { payments (one page), count, total, page, pageSize }.
  listPayments: handle(async (req, res) => {
    res.json(await service.listPayments(req.user, req.query));
  }),
  // The branch's staff (from the "Cash to collect" alert).
  issueCashCode: handle(async (req, res) => {
    const r = await cashCode.issueCode(actor(req), req.params.id);
    res.status(201).json({ ...r, message: `Type ${r.code} on the customer's screen. It works once, until ${clockTime(r.expiresAt)}.` });
  }),

  options: handle(async (_req, res) => {
    res.json(service.paymentOptions());
  }),
  payByCard: handle(async (req, res) => {
    const r = await service.payByCard(req.user, req.body);
    res.status(201).json({ ...r, message: `Payment received. Booking ${req.body.reference} is confirmed.` });
  }),

  checkout: handle(async (req, res) => {
    res.json(await service.startCheckout(req.user, req.body.reference));
  }),

  // Answers 200 quickly for every verified event, so Stripe stops retrying it.
  webhook: handle(async (req, res) => {
    const result = await service.handleWebhook(req.rawBody, req.headers['stripe-signature']);
    res.json({ received: true, result });
  }),

  recordOffice: handle(async (req, res) => {
    const result = await service.recordOfficePayment(actor(req), req.body);
    res.status(201).json({ ...result, message: `Payment recorded. Booking ${req.body.reference} is confirmed.` });
  }),

  listRefunds: handle(async (req, res) => {
    res.json({ refunds: await service.listRefunds(req.user, req.query) });
  }),

  completeRefund: handle(async (req, res) => {
    const refund = await service.completeOfficeRefund(req.params.id, req.body, actor(req));
    res.json({ refund, message: 'Refund recorded as paid.' });
  }),
};
