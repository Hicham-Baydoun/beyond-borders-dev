// M4 Booking: turns HTTP requests into service calls.
const { handle, actor } = require('../../lib/http');
const service = require('./service');
const waitlist = require('./waitlist');

const { formatUsd: money, csvCell } = require('../../lib/format');
const { MAX_SAVED_TRAVELERS, PRICE_CATEGORY_LABEL } = require('@bb/shared');

// ENH-03: one CSV row per traveler, in room order, with a UTF-8 byte order mark so Excel reads Arabic names.
// csvCell neutralises names typed like a formula (=, +, -, @).
function roomingCsv(list) {
  const lines = [['Booking', 'Customer', 'Room', 'Room type', 'Traveler', 'Date of birth', 'Age group'].join(',')];
  for (const r of list.rooms) {
    for (const t of r.travelers) {
      lines.push([r.reference, r.customer, r.roomNo ?? '', r.roomLabel, t.fullName, t.dateOfBirth, PRICE_CATEGORY_LABEL[t.ageGroup]].map(csvCell).join(','));
    }
  }
  return `${String.fromCharCode(0xfeff)}${lines.join('\r\n')}\r\n`;
}
const isCustomer = (req) => req.user.role === 'CUSTOMER';

// What the cancellation means for the money, in one sentence (FR-BKG-06).
function cancelMessage({ quote, refund }) {
  if (!refund) {
    return Number(quote.amountPaid) > 0
      ? `The booking is cancelled. Under the cancellation policy no refund is due ${quote.daysBefore} days before departure.`
      : 'The booking is cancelled. Nothing was paid, so there is no refund.';
  }
  const how = refund.method === 'CARD' ? 'to the card used for payment' : refund.method === 'CASH' ? 'in cash at the agency' : 'by bank transfer';
  return `The booking is cancelled. A refund of ${money(refund.amount)} (${quote.percent}% of ${money(quote.amountPaid)}) will be paid ${how}.`;
}

module.exports = {
  list: handle(async (req, res) => {
    const bookings = isCustomer(req) ? await service.listMine(req.user) : await service.listForStaff(req.user, req.query);
    res.json({ bookings });
  }),

  create: handle(async (req, res) => {
    // ENH-05: when a code was not used because the automatic discount is better, the message says so.
    // ENH-07: "Save these travelers for next time" says when some could not be saved (for example, a full account).
    const unsaved = (n) => `${n === 1 ? '1 traveler was' : `${n} travelers were`} not saved for next time (an account keeps at most ${MAX_SAVED_TRAVELERS}).`;
    const notice = (b) =>
      [b.promoNotice, b.savedTravelers?.notSaved && unsaved(b.savedTravelers.notSaved)]
        .filter(Boolean)
        .map((text) => ` ${text}`)
        .join('');
    if (isCustomer(req)) {
      const booking = await service.createOnlineBooking(req.user, req.body);
      return res.status(201).json({
        booking,
        message: `Your places are held for ${service.HOLD_MINUTES} minutes. Pay before then to confirm the booking.${notice(booking)}`,
      });
    }
    const booking = await service.createAgentBooking(actor(req), req.body);
    res.status(201).json({
      booking,
      message: `Booking ${booking.reference} is held for ${service.AGENT_HOLD_HOURS} hours. Record the payment to confirm it.${notice(booking)}`,
    });
  }),

  quote: handle(async (req, res) => {
    res.json({ quote: await service.quote(req.user, req.body) });
  }),

  get: handle(async (req, res) => {
    res.json({ booking: await service.getBooking(req.params.ref, req.user) });
  }),

  changeTravelers: handle(async (req, res) => {
    const booking = await service.changeTravelers(req.params.ref, req.user, req.body.travelers);
    res.json({ booking, message: 'Traveler details saved.' });
  }),

  refundQuote: handle(async (req, res) => {
    res.json({ quote: await service.refundQuote(req.params.ref, req.user) });
  }),

  extendHold: handle(async (req, res) => {
    const r = await service.extendHold(req.params.ref, actor(req));
    res.json({ ...r, message: r.extended ? `The places are now held for ${r.hours} hours.` : `The places are already held for at least ${r.hours} hours.` });
  }),

  joinWaitlist: handle(async (req, res) => {
    const entry = await waitlist.join(req.user, req.body);
    res.status(201).json({ entry, message: `You are number ${entry.position} on the waiting list. We will email you if places come back.` });
  }),
  myWaitlist: handle(async (req, res) => {
    res.json({ entries: await waitlist.listMine(req.user) });
  }),
  leaveWaitlist: handle(async (req, res) => {
    await waitlist.leave(req.user, Number(req.params.id));
    res.json({ message: 'You left the waiting list.' });
  }),
  departureWaitlist: handle(async (req, res) => {
    res.json({ entries: await waitlist.forDeparture(Number(req.params.id), req.user) });
  }),
  offerWaitlist: handle(async (req, res) => {
    const entry = await waitlist.offerByHand(actor(req), Number(req.params.id));
    res.json({ entry, message: `The places are held for ${waitlist.OFFER_HOURS} hours and the customer is emailed a link to book them.` });
  }),

  roomingList: handle(async (req, res) => {
    const list = await service.roomingList(Number(req.params.id), req.user);
    if (req.query.format !== 'csv') return res.json(list);
    res.set('Content-Type', 'text/csv; charset=utf-8');
    res.set('Content-Disposition', `attachment; filename="Rooming_list_${list.departure.departureDate}_${req.params.id}.csv"`);
    res.send(roomingCsv(list));
  }),

  cancel: handle(async (req, res) => {
    const result = await service.cancel(req.params.ref, req.user, req.body.reason);
    res.json({ ...result, message: cancelMessage(result) });
  }),
};
