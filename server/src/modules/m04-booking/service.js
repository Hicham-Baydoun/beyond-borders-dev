// M4 Booking: business rules. Other modules call these functions, never the repository.
// FR-BKG-01 online booking, FR-BKG-02 passport check, FR-BKG-03 no overbooking, FR-BKG-04 reference,
// FR-BKG-05 My Bookings and traveler changes, FR-BKG-06 cancel with the refund amount, FR-BKG-07 agent bookings,
// FR-BKG-08 expire holds, FR-BKG-09 complete trips, FR-BKG-10 status changes,
// FR-SRC-04 places left (one source of truth, used by M2, M3 and here).
const prisma = require('../../lib/prisma');
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');
const { protectPassport, toTravelerDto } = require('../../lib/passport');
const { isStaffRole } = require('@bb/shared');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict, forbidden, notFound } = require('../../lib/errors');
const accounts = require('../m01-accounts/service');
const { travelerPrices, priceLines, linesTotal, percentOf, day } = require('../m02-catalog/pricing');
const {
  BEDS,
  PRICE_CATEGORY_LABEL,
  ROOM_TYPE_LABEL,
  defaultRooms,
  isInfant,
  priceCategory,
  roomProblem,
} = require('@bb/shared');
const { assertTransition } = require('./stateMachine');
const { generateReference } = require('./reference');
const { calculateRefund, daysBetween } = require('./refund');
const repo = require('./repository');

// These modules also call this one, so they are loaded on first use (no require cycle).
const catalog = () => require('../m02-catalog/service');
const payments = () => require('../m05-payment/service');
const policy = () => require('../m11-admin/service');
const documents = () => require('../m06-documents/service');
const customers = () => require('../m07-customers/service'); // ENH-07 (KAN-112): saved travelers

const HOLD_MINUTES = 15; // BR-02, online bookings
const AGENT_HOLD_HOURS = 24; // BR-02, agent bookings
const CHANGE_DAYS = 7; // BR-04, traveler changes until 7 days before departure
const REFERENCE_TRIES = 5;
const SYSTEM = { kind: 'SYSTEM', name: 'System' };

const MSG = {
  departureNotFound: 'We could not find this departure. Go back to the trip and choose a date again.',
  notBookable: 'This departure can no longer be booked. Choose another date.',
  bookingNotFound: 'We could not find this booking. Check the reference and try again.',
  changedMeanwhile: 'This booking was changed by someone else a moment ago. Refresh the page and try again.',
  customerClosed: 'This customer account is deactivated, so it cannot get new bookings.',
  changeWindow: `Traveler details can be changed until ${CHANGE_DAYS} days before departure.`,
  callAgency: ' Please call the agency.',
  sameCount: 'The number of travelers cannot be changed. Cancel and book again.',
  notTheseTravelers: 'These travelers do not belong to this booking. Refresh the page and try again.',
  // ENH-02: a new date of birth that moves someone to another price (adult, child, infant) changes the total.
  categoryChange: (name, to) =>
    `With this date of birth, ${name} would pay the ${to.toLowerCase()} price, which changes the booking total. Please contact the agency to make this change.`,
  started: 'This trip has already started, so the booking can no longer be cancelled.',
};

const fieldError = (field, message) => badRequest(message, { [field]: [message] });

// ---------- ENH-04 (KAN-109): extras ----------
const D = require('@prisma/client').Prisma.Decimal;
const PER_LABEL = { PERSON: 'per traveler', BOOKING: 'per booking' };

// The package's active extras the customer ticked, priced for this booking and frozen: per traveler extras count
// every traveler. Refused when one is not (or no longer) offered.
function chosenExtras(offered, ids = [], travelerCount) {
  const byId = new Map(offered.map((e) => [e.id, e]));
  return [...new Set(ids)].map((id) => {
    const e = byId.get(id);
    if (!e)
      throw fieldError(
        'extras',
        'One of the extras is no longer offered on this trip. Refresh the page and choose the extras again.',
      );
    const quantity = e.per === 'PERSON' ? travelerCount : 1;
    return {
      packageExtraId: e.id,
      name: e.name,
      unitPrice: e.price,
      per: e.per,
      quantity,
      amount: new D(e.price).times(quantity).toFixed(2),
      refundable: e.refundable,
    };
  });
}

// Every price line of a booking: travelers by category, single rooms (ENH-03), then extras. Their sum is the total.
function linesOf(b) {
  const extras = (b.extras ?? []).map((e) => ({
    category: 'EXTRA',
    label: e.name,
    unitPrice: new D(e.unitPrice).toFixed(2),
    count: e.quantity,
    amount: new D(e.amount).toFixed(2),
    per: e.per,
  }));
  // ENH-05: what the promo code took off the trip, as a negative line.
  const discount = b.promoDiscount == null ? null : new D(b.promoDiscount);
  const promo =
    discount && discount.gt(0)
      ? [
          {
            category: 'PROMO',
            label: `Code ${b.promoCode?.code ?? ''}`.trim(),
            unitPrice: discount.neg().toFixed(2),
            count: 1,
            amount: discount.neg().toFixed(2),
          },
        ]
      : [];
  return [...priceLines(b.travelers, b.singleSupplement), ...promo, ...extras];
}

// For the refund (FR-BKG-06): what the extras cost, split by whether they are refunded.
const extrasSplit = (b) =>
  (b.extras ?? []).reduce(
    (t, e) =>
      e.refundable
        ? { ...t, refundable: t.refundable.plus(e.amount) }
        : { ...t, nonRefundable: t.nonRefundable.plus(e.amount) },
    {
      refundable: new D(0),
      nonRefundable: new D(0),
    },
  );
const extraDto = (e) => ({
  name: e.name,
  unitPrice: new D(e.unitPrice).toFixed(2),
  per: e.per,
  perLabel: PER_LABEL[e.per],
  quantity: e.quantity,
  amount: new D(e.amount).toFixed(2),
  refundable: e.refundable,
});
const usDate = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
const actorOf = (user) =>
  user.kind === 'CUSTOMER'
    ? { kind: 'CUSTOMER', id: user.id, name: user.name }
    : { kind: 'STAFF', id: user.id, name: user.name, role: user.role };
const daysBefore = (departure, today = agencyToday()) => daysBetween(today, day(departure.departureDate));

// ---------- Places left (FR-SRC-04) ----------

// Map(departureId -> places left), counted now. `db` lets the booking lock use its own transaction.
// opts.exceptCustomerId (ENH-01): that customer's own waiting-list offer is free for them to book.
const placesLeft = (departureIds, db, opts) => repo.placesLeft(departureIds, clock.now(), db, opts);

// ---------- FR-BKG-02 and the checks the shared schema can't do ----------

// Used by online and agent bookings and by traveler changes. An expiry exactly on the return date is accepted
// (TC-BKG-02-02).
function validateTravelers(departure, travelers, today = agencyToday()) {
  travelers.forEach((t, i) => {
    if (t.dateOfBirth > today)
      throw fieldError(`travelers.${i}.dateOfBirth`, `The date of birth of ${t.fullName} can't be in the future.`);
    if (t.passportExpiry < departure.returnDate) {
      throw fieldError(
        `travelers.${i}.passportExpiry`,
        `The passport of ${t.fullName} expires before the return date (${usDate(departure.returnDate)}).`,
      );
    }
  });
}

// t: a validated traveler; priced: its { priceCategory, price } from travelerPrices() (ENH-02).
const travelerRow = (t, priced) => ({
  ...priced,
  fullName: t.fullName,
  dateOfBirth: new Date(`${t.dateOfBirth}T00:00:00Z`),
  passportExpiry: new Date(`${t.passportExpiry}T00:00:00Z`),
  ...protectPassport(t.passportNo), // encrypted; only the last 3 characters in clear (NFR-SEC-03)
});

// ---------- FR-BKG-10 status changes ----------

// Changes the status inside the caller's transaction. Emit the events only after the commit (announce()).
async function changeStatus(tx, booking, to, extra = {}) {
  assertTransition(booking.status, to);
  const now = clock.now();
  const stamps = { ...(to === 'CONFIRMED' && { confirmedAt: now }), ...(to === 'CANCELLED' && { cancelledAt: now }) };
  const ok = await repo.changeStatus(tx, booking.id, booking.status, to, { ...stamps, ...extra });
  if (!ok) throw conflict(MSG.changedMeanwhile);
  return { bookingId: booking.id, reference: booking.reference, from: booking.status, to };
}

const STATUS_EVENTS = {
  CONFIRMED: Events.BOOKING_CONFIRMED,
  CANCELLED: Events.BOOKING_CANCELLED,
  EXPIRED: Events.BOOKING_EXPIRED,
  COMPLETED: Events.BOOKING_COMPLETED,
};

// One audit entry per change (BOOKING_STATUS_CHANGED), plus the specific event other modules listen to.
function announce(change, actor = null) {
  emit(Events.BOOKING_STATUS_CHANGED, { ...change, actor });
  if (STATUS_EVENTS[change.to]) emit(STATUS_EVENTS[change.to], { ...change, actor });
}

// ---------- FR-BKG-01, 03, 04, 07: create a booking ----------

function bookableOrFail(departure, today) {
  if (!departure) throw notFound(MSG.departureNotFound);
  const pkg = departure.package;
  if (
    departure.status !== 'OPEN' ||
    departure.departureDate <= today ||
    pkg.status !== 'ACTIVE' ||
    pkg.destination.status !== 'ACTIVE'
  ) {
    throw conflict(MSG.notBookable);
  }
}

// ENH-03 (KAN-108): the rooms chosen on the Rooms step, or the default ones. Returns, per traveler (input order),
// { roomNo, roomType }. Refused with a message under "rooms" when someone has no bed or a room is over-full.
function roomsFor(departure, travelers, rooms) {
  const singlesOffered = departure.package.singleSupplement != null;
  const chosen = rooms ?? defaultRooms(travelers, departure.departureDate, singlesOffered);
  const problem = roomProblem(chosen, travelers, departure.departureDate, singlesOffered);
  if (problem) throw fieldError('rooms', problem);
  // A Map, not an array indexed by the request's numbers: roomProblem() has checked them, and the scanner (CodeQL)
  // can see that no property name comes from the request.
  const roomOf = new Map();
  chosen.forEach((room, r) => room.travelers.forEach((i) => roomOf.set(i, { roomNo: r + 1, roomType: room.type })));
  return travelers.map((_, i) => roomOf.get(i));
}

// Online and agent bookings share every check; only the hold and "created by" differ (BR-02).
// ---------- ENH-05 (KAN-110): promo codes ----------

const PROMO_USED_UP = 'This code has been used up. Remove it or use another code.';
const PROMO_MINE_USED = 'You have already used this code as many times as it allows. Remove it or use another code.';
const promoErr = (m) => badRequest(m, { promoCode: [m] });

// Uses still held by a booking (paid, or a hold still running). `db`: the booking transaction, after the code's row
// lock, so two customers cannot both take the last use.
async function assertPromoUsesLeft(promo, customerId, db) {
  const { total, mine } = await repo.promoUses(promo.id, customerId, clock.now(), db);
  if (promo.maxUses != null && total >= promo.maxUses) throw promoErr(PROMO_USED_UP);
  if (promo.maxPerCustomer != null && customerId && mine >= promo.maxPerCustomer) throw promoErr(PROMO_MINE_USED);
}

// The whole price of a booking before it is made: BR-01 price, ages (ENH-02), rooms (ENH-03), extras (ENH-04) and
// a promo code (ENH-05). BR-01 keeps one discount: the code replaces the automatic discount only when it saves
// more; otherwise the automatic one stays and `promoNotice` says why. The code applies to the trip, not to extras,
// and never below $0. Used by placeBooking() and by the quote on the booking form.
async function priceBooking({
  customerId,
  departure,
  travelers,
  rooms,
  extraIds,
  promoCode,
  today,
  lenientRooms = false,
}) {
  let roomOf;
  try {
    roomOf = roomsFor(departure, travelers, rooms);
  } catch (err) {
    if (!lenientRooms) throw err;
    roomOf = roomsFor(departure, travelers, undefined); // a quote with rooms still being chosen: the default ones
  }
  const singleSupplement = departure.package.singleSupplement; // ENH-03, frozen with the booking
  const extras = extraIds?.length
    ? chosenExtras(await catalog().activeExtras(departure.package.id), extraIds, travelers.length)
    : []; // ENH-04
  const pricedWith = (prices) =>
    travelerPrices(prices, departure.departureDate, travelers).map((p, i) => ({ ...p, ...roomOf[i] }));
  const tripOf = (priced) => new D(linesTotal(priceLines(priced, singleSupplement)));

  let price = await catalog().priceFor(departure.id, today); // BR-01, frozen on the booking
  let priced = pricedWith(price);
  let promo = null;
  let promoNotice = null;
  if (promoCode) {
    const code = await catalog().promoCodeFor(promoCode, { packageId: departure.package.id, today });
    await assertPromoUsesLeft(code, customerId); // early answer; checked again under the lock
    const base =
      price.discountPercent > 0 ? await catalog().priceFor(departure.id, today, { ignoreDiscounts: true }) : price;
    const basePriced = pricedWith(base);
    const baseTrip = tripOf(basePriced);
    const saving =
      code.kind === 'PERCENT'
        ? baseTrip.times(code.value).div(100).toDecimalPlaces(2, D.ROUND_HALF_UP)
        : D.min(baseTrip, new D(code.value));
    if (baseTrip.minus(saving).lt(tripOf(priced))) {
      price = base;
      priced = basePriced;
      promo = { ...code, discount: saving.toFixed(2) };
    } else {
      const what = code.kind === 'PERCENT' ? `${Number(code.value)}%` : `$${Number(code.value).toFixed(2)}`;
      promoNotice = `The ${price.discountPercent}% ${price.promotionName ?? 'discount'} on this trip saves you more than the code ${code.code} (${what}), so we kept it. Only one discount applies.`;
    }
  }
  const promoFields = { promoCode: promo ? { code: promo.code } : null, promoDiscount: promo?.discount ?? null };
  const lines = linesOf({ travelers: priced, singleSupplement, extras, ...promoFields });
  return { price, priced, roomOf, singleSupplement, extras, promo, promoNotice, lines, totalPrice: linesTotal(lines) };
}

async function placeBooking({
  customerId,
  departureId,
  travelers,
  rooms,
  extras: extraIds,
  promoCode,
  channel,
  staff = null,
  branchId = null,
}) {
  const today = agencyToday();
  const before = await catalog().getDeparture(departureId);
  bookableOrFail(before, today);
  validateTravelers(before, travelers, today);
  const { price, priced, singleSupplement, extras, promo, promoNotice, totalPrice } = await priceBooking({
    customerId,
    departure: before,
    travelers,
    rooms,
    extraIds,
    promoCode,
    today,
  });
  const holdMs = channel === 'AGENT' ? AGENT_HOLD_HOURS * 3_600_000 : HOLD_MINUTES * 60_000;

  for (let attempt = 1; ; attempt += 1) {
    try {
      const booking = await prisma.$transaction(async (tx) => {
        // FR-BKG-03: lock the departure, re-check it, count places with the same transaction, then insert.
        if (!(await repo.lockDeparture(tx, departureId))) throw notFound(MSG.departureNotFound);
        bookableOrFail(await catalog().getDeparture(departureId, tx), today);
        const left = (await placesLeft([departureId], tx, { exceptCustomerId: customerId })).get(departureId) ?? 0;
        if (left < travelers.length) {
          throw conflict(
            left === 0
              ? 'This departure is full. Choose another date.'
              : `Only ${left} ${left === 1 ? 'place is' : 'places are'} left on this departure.`,
            { code: 'NOT_ENOUGH_PLACES', placesLeft: left },
          );
        }
        // ENH-05: the code's row lock, then its uses counted in the same transaction.
        if (promo) {
          await catalog().lockPromoCode(tx, promo.id);
          await assertPromoUsesLeft(promo, customerId, tx);
        }
        return repo.createBooking(
          tx,
          {
            reference: generateReference(),
            customerId,
            departureId,
            channel,
            createdByStaffId: staff?.id ?? null,
            branchId,
            status: 'PENDING',
            pricePerPerson: price.pricePerPerson, // the adult price
            singleSupplement,
            promoCodeId: promo?.id ?? null,
            promoDiscount: promo?.discount ?? null,
            totalPrice,
            holdUntil: new Date(clock.now().getTime() + holdMs),
          },
          travelers.map((t, i) => travelerRow(t, priced[i])),
          extras,
        ).then(async (created) => {
          // ENH-01: a booking made through a waiting-list offer uses its held places; the entry is BOOKED.
          const used = await repo.markWaitlistBooked(tx, departureId, customerId, created.id, clock.now());
          return Object.assign(created, { usedWaitlistOffer: used.count > 0 });
        });
      });
      emit(Events.BOOKING_CREATED, {
        actor: staff,
        bookingId: booking.id,
        reference: booking.reference,
        customerId,
        channel,
        branchId,
        ...(booking.usedWaitlistOffer && { usedWaitlistOffer: true }), // ENH-01: unused offered places go to the next entry
      });
      return { ...summaryDto(booking), promoNotice };
    } catch (err) {
      // FR-BKG-04: a reference clash (extremely rare) rolls the transaction back; try again with a new code.
      const clash = err?.code === 'P2002' && String(err.meta?.target ?? '').includes('reference');
      if (!clash || attempt >= REFERENCE_TRIES) throw err;
    }
  }
}

// ENH-07 (KAN-112): travelers picked from the customer's saved ones get the saved passport number when none was
// typed; with "Save these travelers for next time" they are saved (or updated) once the places are held. Saving
// never fails the booking: the answer says how many were saved.
async function withSavedTravelers(customerId, { travelers, saveTravelers, ...input }, place) {
  const filled = await customers().withSavedPassports(customerId, travelers);
  const booking = await place({ ...input, travelers: filled });
  if (!saveTravelers) return booking;
  try {
    return { ...booking, savedTravelers: await customers().saveTravelersFromBooking(customerId, filled) };
  } catch (err) {
    console.error(`Saving the travelers of booking ${booking.reference} failed:`, err.message);
    return { ...booking, savedTravelers: { saved: 0, notSaved: filled.length } };
  }
}

// customer: the logged-in user ({ id, name }). input: validated by bookingCreateSchema.
const createOnlineBooking = (customer, input) =>
  withSavedTravelers(customer.id, input, ({ departureId, travelers, rooms, extras, promoCode }) =>
    placeBooking({ customerId: customer.id, departureId, travelers, rooms, extras, promoCode, channel: 'ONLINE' }));

// ENH-05: the price the booking form shows before the places are held, with "Have a code?" applied. Travelers may
// still be half typed: only their dates of birth count. Nothing is reserved.
async function quote(user, { departureId, travelers, rooms, extras, promoCode, customerId }) {
  const today = agencyToday();
  const departure = await catalog().getDeparture(departureId);
  bookableOrFail(departure, today);
  if (user.kind !== 'CUSTOMER' && customerId) await accounts.getCustomerFor(user, customerId); // another branch's: 404
  const who = user.kind === 'CUSTOMER' ? user.id : customerId ?? null;
  const r = await priceBooking({ customerId: who, departure, travelers, rooms, extraIds: extras, promoCode, today, lenientRooms: true });
  return { priceLines: r.lines, totalPrice: r.totalPrice, promo: r.promo ? { code: r.promo.code, discount: r.promo.discount } : null, promoNotice: r.promoNotice };
}

// FR-BKG-07: an agent books for a customer they chose; hold 24 hours, "Created by" is the agent.
// BRN-01: an agent's booking belongs to the agent's branch, never one sent in the request; a super admin (head
// office, no branch) must choose one.
// The customer must be one the agent may see (their branch's; head office: anyone).
async function createAgentBooking(staff, { customerId, branchId, ...input }) {
  const customer = await accounts.getCustomerFor(staff, customerId);
  const bookingBranch = await accounts.branchFor(staff, branchId, 'Choose the branch this booking is for.');
  if (customer.status === 'DEACTIVATED') throw conflict(MSG.customerClosed);
  // ENH-07: the chosen customer's saved travelers, as in their own online booking.
  return withSavedTravelers(customerId, input, ({ departureId, travelers, rooms, extras, promoCode }) =>
    placeBooking({ customerId, departureId, travelers, rooms, extras, promoCode, channel: 'AGENT', staff, branchId: bookingBranch }));
}

// BRN-01: which bookings a staff member works with: a super admin, every booking; branch staff, their branch's
// bookings and the online bookings of their branch's customers. b: a booking with customer.branchId.
function staffSees(b, user) {
  const scope = accounts.branchScope(user);
  return scope === null || b.branchId === scope || (b.branchId === null && b.customer?.branchId === scope);
}

// BRN-01: branch staff may change the bookings they see (staffSees); the others only head office. Customers are
// already limited to their own bookings by findAccessible().
function assertMayChange(b, user) {
  if (user.kind === 'CUSTOMER' || staffSees(b, user)) return;
  const owner = b.branchId === null ? 'a customer of another branch' : (b.branch?.name ?? 'another branch');
  throw forbidden(`This booking belongs to ${owner}. Ask that branch or head office to change it.`, { code: 'OTHER_BRANCH' });
}

// For M5 refunds: the same branch rule, by booking id.
async function assertStaffMayChangeById(bookingId, user) {
  const b = await repo.findById(bookingId);
  if (!b) throw notFound(MSG.bookingNotFound);
  assertMayChange(b, user);
}

const summaryDto = (b) => ({
  reference: b.reference,
  status: b.status,
  pricePerPerson: b.pricePerPerson.toFixed(2),
  totalPrice: b.totalPrice.toFixed(2),
  // ENH-02/03/04/05: one line per category, single rooms, the promo code, then extras.
  priceLines: linesOf(b),
  promoCode: b.promoCode?.code ?? null,
  promoDiscount: b.promoDiscount == null ? null : new D(b.promoDiscount).toFixed(2),
  currency: b.currency,
  travelers: b.travelers.length,
  holdUntil: b.holdUntil,
});

// ---------- Reading bookings ----------

// Customers reach only their own bookings; staff the bookings of their branch and of its customers (staffSees). Anything
// else looks like it does not exist (TC-ACC-04-03).
const canSee = (b, user) => Boolean(b) && ((user.kind === 'CUSTOMER' && b.customerId === user.id) || (isStaffRole(user.role) && staffSees(b, user)));
async function findAccessible(reference, user) {
  const b = await repo.findByReference(reference);
  if (!canSee(b, user)) throw notFound(MSG.bookingNotFound);
  return b;
}

const holdActive = (b) => b.status === 'PENDING' && b.holdUntil > clock.now();

// What the person may do now; the server checks the same rules again when they try.
function allowedActions(b, departure) {
  const days = daysBefore(departure);
  const open = b.status === 'CONFIRMED' || holdActive(b);
  return {
    canEditTravelers: open && days >= CHANGE_DAYS,
    canCancel: (b.status === 'CONFIRMED' || b.status === 'PENDING') && days >= 1,
    daysBefore: days,
  };
}

const departureDto = (d) => ({
  id: d.id,
  departureDate: d.departureDate,
  returnDate: d.returnDate,
  package: { id: d.package.id, title: d.package.title, destination: d.package.destination },
});

// GET /bookings/:ref. Passports go through toTravelerDto(): full for staff, last 3 characters for customers.
async function getBooking(reference, user) {
  const b = await findAccessible(reference, user);
  const staffView = isStaffRole(user.role);
  // Independent reads, in parallel (this is the most visited booking page).
  const [departure, paymentRows, documentRows, customer] = await Promise.all([
    catalog().getDeparture(b.departureId),
    payments().paymentsForBooking(b.id),
    documents().listForBooking(b.id),
    staffView ? accounts.getCustomer(b.customerId) : null,
  ]);
  const holdMs = b.status === 'PENDING' ? b.holdUntil.getTime() - clock.now().getTime() : 0;
  return {
    ...summaryDto(b),
    holdActive: holdMs > 0,
    // The countdown starts from the server's clock, so it stays right when testers move the staging clock.
    holdSecondsLeft: Math.max(0, Math.floor(holdMs / 1000)),
    channel: b.channel,
    createdAt: b.createdAt,
    confirmedAt: b.confirmedAt,
    cancelledAt: b.cancelledAt,
    cancelReason: b.cancelReason,
    createdBy: b.createdByStaff?.fullName ?? null,
    ...(staffView && { branch: b.branch ?? null }),
    // ENH-06: pay-by-link tracking for the agent (paid = CONFIRMED).
    ...(staffView && { paymentLink: { sentAt: b.paymentLinkSentAt, openedAt: b.paymentLinkOpenedAt } }),
    ...allowedActions(b, departure),
    extras: (b.extras ?? []).map(extraDto), // ENH-04
    amountPaid: payments().amountPaidFrom(paymentRows),
    departure: departureDto(departure),
    travelers: b.travelers.map((t) => ({
      ...toTravelerDto({ ...t, dateOfBirth: day(t.dateOfBirth), passportExpiry: day(t.passportExpiry) }, user.role),
      priceCategory: t.priceCategory, // ENH-02
      price: t.price.toFixed(2),
      roomNo: t.roomNo, // ENH-03 (null on bookings made before rooms)
      roomType: t.roomType,
    })),
    payments: paymentRows,
    // FR-DOC-02: invoice, itinerary and travel documents, once the booking has been confirmed.
    documentsReady: Boolean(b.confirmedAt),
    documents: documentRows,
    ...(staffView && { customer }),
  };
}

// One row of a booking list. customers: Map from accounts.customersByIds (staff lists only).
const listItem = (b, departures, customers) => {
  const d = departures.get(b.departureId);
  const c = customers?.get(b.customerId);
  return {
    reference: b.reference,
    status: b.status,
    channel: b.channel,
    totalPrice: b.totalPrice.toFixed(2),
    currency: b.currency,
    travelers: b._count.travelers,
    createdAt: b.createdAt,
    holdUntil: b.holdUntil,
    createdBy: b.createdByStaff?.fullName ?? null,
    ...(customers && { branch: b.branch ?? null }),
    departure: d ? departureDto(d) : null,
    ...(customers && { customer: c ? { id: c.id, fullName: c.fullName, email: c.email, phone: c.phone } : null }),
  };
};

// FR-BKG-05: a customer's own bookings, every status, newest first (FR-CUS-03 history).
async function listMine(customer) {
  const rows = await repo.listByCustomer(customer.id);
  const departures = await catalog().getDepartures([...new Set(rows.map((b) => b.departureId))]);
  return rows.map((b) => listItem(b, departures));
}

// Staff list. q: a booking reference, or a customer's name, email or phone (FR-CUS-02 rules).
// BRN-01: branch staff see their branch's bookings and online ones; a super admin sees all and may filter by
// branchId (a number, or 'online').
async function listForStaff(user, { q, status, customerId, branchId } = {}) {
  const term = (q ?? '').trim();
  const filter = { status, customerId, branch: accounts.branchFilter(user, branchId) };
  if (term) {
    filter.customerIds = (await accounts.searchCustomers(term)).map((c) => c.id);
    if (/^[A-Za-z0-9]{6}$/.test(term)) filter.reference = term.toUpperCase();
  }
  const rows = await repo.listForStaff(filter);
  const [departures, customers] = await Promise.all([
    catalog().getDepartures([...new Set(rows.map((b) => b.departureId))]),
    accounts.customersByIds([...new Set(rows.map((b) => b.customerId))]),
  ]);
  return rows.map((b) => listItem(b, departures, customers));
}

const countByCustomer = (customerIds) => repo.countByCustomer(customerIds);

// FR-SRC-02: Map(packageId -> confirmed bookings in the last `days` days).
const popularityByPackage = (packageIds, days) =>
  repo.popularityByPackage(packageIds, new Date(clock.now().getTime() - days * 86_400_000));

// Map(bookingId -> { reference, status, customerName, tripTitle, departureDate, totalPrice, holdUntil }) for M5's
// refund list and its cash payments waiting at a branch.
async function summariesByIds(ids) {
  if (!ids.length) return new Map();
  const rows = await repo.findManyByIds(ids);
  const [departures, customers] = await Promise.all([
    catalog().getDepartures([...new Set(rows.map((b) => b.departureId))]),
    accounts.customersByIds([...new Set(rows.map((b) => b.customerId))]),
  ]);
  return new Map(
    rows.map((b) => [
      b.id,
      {
        reference: b.reference,
        status: b.status,
        branchId: b.branchId,
        branchName: b.branch?.name ?? null,
        customerName: customers.get(b.customerId)?.fullName ?? null,
        tripTitle: departures.get(b.departureId)?.package.title ?? null,
        departureDate: departures.get(b.departureId)?.departureDate ?? null,
        totalPrice: b.totalPrice.toFixed(2),
        currency: b.currency,
        holdUntil: b.holdUntil,
      },
    ]),
  );
}

// ---------- FR-BKG-05: change traveler details ----------

function assertChangeable(b, departure, user) {
  if (!(b.status === 'CONFIRMED' || holdActive(b))) {
    throw conflict(
      b.status === 'PENDING'
        ? 'The time to pay for this booking has ended, so it can no longer change.'
        : `This booking is ${b.status.toLowerCase()}, so its travelers can no longer change.`,
    );
  }
  if (daysBefore(departure) < CHANGE_DAYS)
    throw conflict(MSG.changeWindow + (user.kind === 'CUSTOMER' ? MSG.callAgency : ''), {
      code: 'CHANGE_WINDOW_CLOSED',
    });
}

// ENH-02 (FR-BKG-05): a traveler keeps the price frozen at booking unless a new date of birth moves them to another
// category. Customers are then asked to contact the agency; staff may make the change, and the new category's price
// is the booking's frozen adult price times the package's rate. Returns [{ priceCategory, price }] in input order,
// with .changed = true when the total changes.
function repriceTravelers(b, departure, travelers, user) {
  const current = new Map(b.travelers.map((t) => [t.id, t]));
  const rates = departure.package;
  const adult = b.pricePerPerson.toFixed(2);
  const prices = {
    pricePerPerson: adult,
    childPrice: rates.childPercent == null ? null : percentOf(adult, rates.childPercent),
    infantPrice: rates.infantPercent == null ? null : percentOf(adult, rates.infantPercent),
  };
  const fresh = travelerPrices(prices, departure.departureDate, travelers);
  let changed = false;
  const priced = travelers.map((t, i) => {
    const before = current.get(t.id);
    // Keep the frozen price when the DOB is unchanged, even if catalog rates changed later.
    if (day(before.dateOfBirth) === t.dateOfBirth) return { priceCategory: before.priceCategory, price: before.price.toFixed(2) };
    if (fresh[i].priceCategory === before.priceCategory)
      return { priceCategory: before.priceCategory, price: before.price.toFixed(2) };
    if (user.kind === 'CUSTOMER') {
      throw conflict(MSG.categoryChange(t.fullName, PRICE_CATEGORY_LABEL[fresh[i].priceCategory]), {
        code: 'PRICE_CATEGORY_CHANGE',
      });
    }
    changed = true;
    return fresh[i];
  });
  return Object.assign(priced, { changed });
}

// ENH-03: a new date of birth can turn an infant into a traveler who needs a bed, so every stored room must still
// have a bed for each adult and child. Rooms with a bed to spare are fine. Bookings made before rooms (no roomNo)
// have nothing to check.
function assertRoomsStillFit(b, departure, travelers) {
  const stored = new Map(b.travelers.map((t) => [t.id, t]));
  const rooms = new Map(); // roomNo -> { type, beds needed }
  for (const t of travelers) {
    const { roomNo, roomType } = stored.get(t.id);
    if (roomNo == null) continue;
    const room = rooms.get(roomNo) ?? { type: roomType, needed: 0 };
    if (!isInfant(t, day(departure.departureDate))) room.needed += 1;
    rooms.set(roomNo, room);
  }
  for (const [roomNo, room] of rooms) {
    if (room.needed > BEDS[room.type]) {
      throw fieldError(
        'travelers',
        `With these dates of birth, room ${roomNo} (${ROOM_TYPE_LABEL[room.type].toLowerCase()}) would need ${room.needed} beds but has ${BEDS[room.type]}. Please contact the agency to change the rooms.`,
      );
    }
  }
}

async function changeTravelers(reference, user, travelers) {
  const b = await findAccessible(reference, user);
  assertMayChange(b, user);
  const departure = await catalog().getDeparture(b.departureId);
  assertChangeable(b, departure, user);
  if (travelers.length !== b.travelers.length) throw fieldError('travelers', MSG.sameCount);
  const own = new Set(b.travelers.map((t) => t.id));
  if (new Set(travelers.map((t) => t.id)).size !== own.size || travelers.some((t) => !own.has(t.id)))
    throw fieldError('travelers', MSG.notTheseTravelers);
  validateTravelers(departure, travelers);
  assertRoomsStillFit(b, departure, travelers);
  const priced = repriceTravelers(b, departure, travelers, user);

  await prisma.$transaction(async (tx) => {
    const locked = await repo.lockById(tx, b.id);
    if (locked.status !== b.status) throw conflict(MSG.changedMeanwhile);
    await repo.updateTravelers(
      tx,
      b.id,
      travelers.map((t, i) => ({ id: t.id, ...travelerRow(t, priced[i]) })),
    );
    if (priced.changed) {
      const rows = b.travelers.map((t) => ({ ...t, ...priced[travelers.findIndex((x) => x.id === t.id)] }));
      // A fixed promo discount can now be more than the trip itself: it is capped at the trip, so the total never
      // goes below the extras (never negative).
      const trip = new D(linesTotal(priceLines(rows, b.singleSupplement)));
      const promoDiscount = b.promoDiscount == null ? null : D.min(new D(b.promoDiscount), trip).toFixed(2);
      await repo.setTotalPrice(tx, b.id, linesTotal(linesOf({ ...b, travelers: rows, promoDiscount })), promoDiscount);
    }
  });
  emit(Events.BOOKING_TRAVELERS_CHANGED, {
    actor: actorOf(user),
    bookingId: b.id,
    reference: b.reference,
    travelers: travelers.map((t) => t.fullName),
  });
  return getBooking(reference, user);
}

// ---------- FR-BKG-06: cancel, showing the refund first ----------

function assertCancellable(b, departure) {
  if (b.status !== 'PENDING' && b.status !== 'CONFIRMED')
    throw conflict(`This booking is ${b.status.toLowerCase()}, so it cannot be cancelled.`);
  if (daysBefore(departure) < 1) throw conflict(MSG.started);
}

// The policy in force when the booking was CREATED applies (FR-ADM-04). `db`: the caller's transaction.
// rules: from policy().rulesFor(), read before any transaction starts.
async function quoteFor(b, departure, rules, db) {
  return calculateRefund({
    extras: extrasSplit(b), // ENH-04: refundable extras in full, the trip by the rules
    amountPaid: await payments().amountPaid(b.id, db),
    departureDate: day(departure.departureDate),
    today: agencyToday(),
    rules,
  });
}

// GET /bookings/:ref/refund-quote: shown in the cancel dialog before the person confirms.
async function refundQuote(reference, user) {
  const b = await findAccessible(reference, user);
  const departure = await catalog().getDeparture(b.departureId);
  assertCancellable(b, departure);
  return quoteFor(b, departure, await policy().rulesFor(b.createdAt));
}

// Cancels in one transaction (the places are free at once: places left counts only PENDING and CONFIRMED),
// then asks M5 for the refund after the commit (a card refund calls the gateway).
// The departure and the policy are read BEFORE the transaction: inside it, every query must use `tx`, or a busy
// server could run out of database connections while transactions wait for a second one.
async function cancel(reference, user, reason) {
  const b = await findAccessible(reference, user);
  assertMayChange(b, user);
  const actor = actorOf(user);
  const [departure, rules] = await Promise.all([catalog().getDeparture(b.departureId), policy().rulesFor(b.createdAt)]);
  const outcome = await withLockedBookingById(b.id, async (tx, booking) => {
    assertCancellable(booking, departure);
    const quote = await quoteFor(booking, departure, rules, tx);
    const change = await changeStatus(tx, booking, 'CANCELLED', { cancelReason: reason });
    return { booking, quote, change };
  });
  // The cancellation email (FR-NOT-02) states the refund, so the amount travels with the event.
  announce({ ...outcome.change, reason, refundAmount: outcome.quote.refundAmount }, actor);
  const refund =
    Number(outcome.quote.refundAmount) > 0
      ? await payments().startRefund({ booking: outcome.booking, amount: outcome.quote.refundAmount, reason, actor })
      : null;
  return { booking: await getBooking(reference, user), quote: outcome.quote, refund };
}

// ---------- FR-CAT-05: the agency cancels a departure ----------

// Who is affected, with what they would get back (100% of what they paid).
async function bookingsOnDeparture(departureId) {
  const rows = await repo.listActiveOnDeparture(departureId);
  const [customers, paid] = await Promise.all([
    accounts.customersByIds([...new Set(rows.map((b) => b.customerId))]),
    payments().amountsPaid(rows.map((b) => b.id)),
  ]);
  return rows.map((b) => ({
    reference: b.reference,
    status: b.status,
    travelers: b._count.travelers,
    customer: customers.get(b.customerId)?.fullName ?? null,
    refundAmount: paid.get(b.id) ?? '0.00',
  }));
}

// Cancels every Pending or Confirmed booking of a cancelled departure: each in its own transaction, then a 100%
// refund of what was paid. Returns [{ reference, refund }].
async function cancelForDeparture(departureId, reason, actor) {
  const results = [];
  for (const { id } of await repo.listActiveOnDeparture(departureId)) {
    const outcome = await withLockedBookingById(id, async (tx, booking) => {
      if (booking.status !== 'PENDING' && booking.status !== 'CONFIRMED') return null; // changed meanwhile
      const refundAmount = await payments().amountPaid(booking.id, tx);
      const change = await changeStatus(tx, booking, 'CANCELLED', { cancelReason: reason });
      return { booking, change, refundAmount };
    });
    if (!outcome) continue;
    announce({ ...outcome.change, reason, refundAmount: outcome.refundAmount, byAgency: true }, actor);
    const refund =
      Number(outcome.refundAmount) > 0
        ? await payments().startRefund({ booking: outcome.booking, amount: outcome.refundAmount, reason, actor })
        : null;
    results.push({ reference: outcome.booking.reference, refund });
  }
  return results;
}

// ---------- Timed jobs, run by M12 ----------

// FR-BKG-08, every minute: unpaid bookings whose hold ended become EXPIRED (user "System" in the audit log).
async function expireHolds() {
  const rows = await repo.expireDueHolds(clock.now());
  for (const r of rows) announce({ bookingId: r.id, reference: r.reference, from: 'PENDING', to: 'EXPIRED' }, SYSTEM);
  return { expired: rows.length };
}

// FR-BKG-09, daily at 00:05 and at startup: trips that came back yesterday or earlier are COMPLETED, which
// allows a review (FR-REV-01). Departures that have left become DEPARTED.
async function completeFinishedTrips() {
  const today = agencyToday();
  const departed = await catalog().markDeparted(today);
  const rows = await repo.completeFinished(today, clock.now());
  for (const r of rows)
    announce({ bookingId: r.id, reference: r.reference, from: 'CONFIRMED', to: 'COMPLETED' }, SYSTEM);
  return { completed: rows.length, departed };
}

// ---------- For M6 (documents) and M8 (emails) ----------

// Who may open a booking's documents: its customer, or staff. Others get 404, as for the booking itself.
// The branch comes along for the change rule (assertMayChange) when staff attach a document.
const docRef = (b) => ({ id: b.id, reference: b.reference, status: b.status, confirmedAt: b.confirmedAt, branchId: b.branchId, branch: b.branch ?? null, customer: b.customer ?? null });
const findForDocuments = async (reference, user) => docRef(await findAccessible(reference, user));
async function findForDocumentsById(bookingId, user) {
  const b = await repo.findById(bookingId);
  if (!canSee(b, user)) throw notFound(MSG.bookingNotFound);
  return docRef(b);
}

// Everything an invoice, an itinerary or an email shows about a booking. Traveler names only: passports never
// appear in documents or emails. Null when the booking does not exist.
async function documentData(bookingId) {
  const b = await repo.findById(bookingId);
  if (!b) return null;
  const [departure, customer, paymentRows] = await Promise.all([
    catalog().getDeparture(b.departureId),
    accounts.getCustomer(b.customerId),
    payments().paymentsForBooking(b.id),
  ]);
  return {
    id: b.id,
    reference: b.reference,
    status: b.status,
    channel: b.channel,
    createdAt: b.createdAt,
    confirmedAt: b.confirmedAt,
    cancelledAt: b.cancelledAt,
    cancelReason: b.cancelReason,
    pricePerPerson: b.pricePerPerson.toFixed(2),
    totalPrice: b.totalPrice.toFixed(2),
    priceLines: linesOf(b), // ENH-02, ENH-03, ENH-04
    extras: (b.extras ?? []).map(extraDto),
    currency: b.currency,
    customer: {
      id: customer.id,
      fullName: customer.fullName,
      email: customer.email,
      phone: customer.phone,
      language: customer.language ?? 'en',
      whatsappOptIn: customer.whatsappOptIn, // ENH-12
    },
    travelers: b.travelers.map((t) => ({
      fullName: t.fullName,
      dateOfBirth: day(t.dateOfBirth),
      priceCategory: t.priceCategory,
      price: t.price.toFixed(2),
      roomNo: t.roomNo,
      roomType: t.roomType,
    })),
    departure: { ...departureDto(departure), package: departure.package },
    payments: paymentRows,
  };
}

// ---------- ENH-03 (KAN-108): the rooming list for the hotel ----------

// Every traveler of the departure's CONFIRMED (and, after the trip, COMPLETED) bookings, grouped by room. Names,
// dates of birth and age groups only: no passports and no prices. Head office (a super admin) gets the whole departure,
// the list the hotel needs; branch staff get the bookings they see (their branch's and its customers'). Bookings made
// before rooms were chosen are listed with "Room not chosen".
async function roomingList(departureId, user) {
  const departure = await catalog().getDeparture(departureId);
  if (!departure) throw notFound('We could not find this departure. Refresh the page and try again.');
  const rows = await repo.listForRooming(departureId, accounts.branchFilter(user));
  const customers = await accounts.customersByIds([...new Set(rows.map((b) => b.customerId))]);
  const rooms = [];
  for (const b of rows) {
    const byRoom = new Map();
    for (const t of b.travelers) {
      const key = t.roomNo ?? 'none';
      if (!byRoom.has(key)) byRoom.set(key, { roomNo: t.roomNo, roomType: t.roomType, travelers: [] });
      // The real age group (not the price paid: a child on a trip without child rates pays as an adult).
      const ageGroup = priceCategory(day(t.dateOfBirth), departure.departureDate, { childPrice: 0, infantPrice: 0 });
      byRoom.get(key).travelers.push({ fullName: t.fullName, dateOfBirth: day(t.dateOfBirth), ageGroup });
    }
    for (const room of byRoom.values()) {
      rooms.push({
        reference: b.reference,
        customer: customers.get(b.customerId)?.fullName ?? null,
        roomNo: room.roomNo,
        roomType: room.roomType,
        roomLabel: room.roomType ? `${ROOM_TYPE_LABEL[room.roomType]} room` : 'Room not chosen',
        travelers: room.travelers,
      });
    }
  }
  const count = (type) => rooms.filter((r) => r.roomType === type).length;
  return {
    departure: departureDto(departure),
    rooms,
    totals: {
      travelers: rooms.reduce((n, r) => n + r.travelers.length, 0),
      double: count('DOUBLE'),
      twin: count('TWIN'),
      single: count('SINGLE'),
    },
  };
}

// For M6's invoice layout: the booking with the columns M6 asks for (select: built from the database schema, never
// passports or other private columns) and its price lines. Null when the booking does not exist.
// The select brings what the price lines need (travelers' prices and rooms, extras, single supplement, promo code).
async function invoiceRecord(bookingId, select) {
  const row = await repo.selectById(bookingId, select);
  return row && { ...row, priceLines: linesOf(row) };
}

// For M11's alerts: of these booking ids, the online bookings of customers of this branch.
const onlineBookingIdsOfBranch = (ids, branchId) => (ids.length ? repo.onlineBookingIdsOfBranch(ids, branchId) : []);

// ENH-05: for the promo code list (M2): Map(codeId -> { uses, paidBookings, revenue, saved }).
async function promoStats(ids) {
  if (!ids.length) return new Map();
  const rows = await repo.promoStats(ids, clock.now());
  return new Map(
    rows.map((r) => [
      r.id,
      {
        uses: r.uses,
        paidBookings: r.paidBookings,
        revenue: new D(r.revenue).toFixed(2),
        saved: new D(r.saved).toFixed(2),
      },
    ]),
  );
}

// ---------- ENH-06 (KAN-111): pay-by-link ----------

// The booking an agent sends a payment link for (their branch's, or online, BRN-01).
async function paymentLinkTarget(reference, staff) {
  const b = await findAccessible(reference, staff);
  assertMayChange(b, staff);
  const customer = await accounts.getCustomer(b.customerId);
  return { id: b.id, reference: b.reference, status: b.status, holdUntil: b.holdUntil, holdActive: holdActive(b), totalPrice: b.totalPrice.toFixed(2), customer };
}

// A phone booking's hold extended up to the agency's maximum (M11 setting), from now. Unused payment links last as
// long (M1).
async function extendHold(reference, staff) {
  const b = await findAccessible(reference, staff);
  assertMayChange(b, staff);
  if (!holdActive(b)) throw conflict(b.status === 'PENDING' ? 'The hold has already ended. Create a new booking.' : `This booking is ${b.status.toLowerCase()}, so its hold cannot change.`);
  const hours = (await policy().getSettings()).paymentLinkHoldHours;
  // Under the departure's lock, like placeBooking (FR-BKG-03): a hold that ended meanwhile has given its places away,
  // so it is never revived.
  const outcome = await prisma.$transaction(async (tx) => {
    await repo.lockDeparture(tx, b.departureId);
    const now = clock.now();
    const until = new Date(now.getTime() + hours * 3_600_000);
    const result = await repo.extendHoldIfActive(tx, b.id, now, until);
    if (!result) throw conflict('The hold has already ended. Create a new booking.');
    return { until, extended: result === 'extended' };
  });
  if (!outcome.extended) return { holdUntil: b.holdUntil, hours, extended: false };
  const until = outcome.until;
  await accounts.extendPaymentLinkTokens(b.id, until);
  emit(Events.BOOKING_HOLD_EXTENDED, { actor: actorOf(staff), bookingId: b.id, reference: b.reference, holdUntil: until, hours });
  return { holdUntil: until, hours, extended: true };
}

const notePaymentLink = (bookingId, what) => repo.updateBooking(bookingId, what === 'sent' ? { paymentLinkSentAt: clock.now() } : { paymentLinkOpenedAt: clock.now() });

// What the payment page shows: the trip, the travelers' names, the price lines and the hold. No passports.
async function paymentLinkView(bookingId) {
  const data = await documentData(bookingId);
  if (!data) return null;
  const b = await repo.findById(bookingId);
  const holdMs = b.status === 'PENDING' ? b.holdUntil.getTime() - clock.now().getTime() : 0;
  return {
    id: b.id,
    reference: data.reference,
    status: data.status,
    holdActive: holdMs > 0,
    holdSecondsLeft: Math.max(0, Math.floor(holdMs / 1000)),
    firstOpen: !b.paymentLinkOpenedAt,
    customerName: data.customer.fullName,
    customerEmail: data.customer.email,
    trip: { title: data.departure.package.title, destination: data.departure.package.destination, departureDate: data.departure.departureDate, returnDate: data.departure.returnDate },
    travelers: data.travelers.map((t) => t.fullName),
    priceLines: data.priceLines,
    totalPrice: data.totalPrice,
    currency: data.currency,
  };
}

// M5 checks the token, then pays this booking (raw row, like getBookingForPayment).
const getBookingForPaymentById = (id) => repo.findById(id);

// FR-NOT-04: confirmed bookings leaving on this agency day.
const confirmedDepartingOn = (date) => repo.listConfirmedDepartingOn(date);

// ---------- For M11 (alerts, KAN-101) ----------
async function alertContext(id) {
  const b = await repo.findById(id);
  return b ? { id: b.id, reference: b.reference, branchId: b.branchId ?? null } : null;
}

// ---------- For M9 (reviews) ----------

// The customer's own booking (others 404), with what a review needs.
async function findForReview(reference, customer) {
  const b = await findAccessible(reference, customer);
  return { id: b.id, reference: b.reference, status: b.status };
}
const bookingIdsForPackage = (packageId) => repo.idsForPackage(packageId);
// Map(bookingId -> { reference, customerId, packageId, packageTitle }).
const reviewContextOf = async (ids) =>
  new Map(
    (ids.length ? await repo.forReviews(ids) : []).map((b) => [
      b.id,
      {
        reference: b.reference,
        customerId: b.customerId,
        packageId: b.departure.package.id,
        packageTitle: b.departure.package.title,
      },
    ]),
  );

// ---------- For M5 (payments) ----------

// The fields a payment needs. Customers only get their own booking.
async function getBookingForPayment(reference, customerId) {
  const b = await repo.findByReference(reference);
  if (!b || b.customerId !== customerId) throw notFound(MSG.bookingNotFound);
  return b;
}

const setCheckoutSession = (bookingId, sessionId) => repo.setCheckoutSession(bookingId, sessionId);

// Run fn(tx, booking) with the booking row locked, so M5 can record a payment or refund and change the status in
// one transaction without touching M4's tables itself. booking is null when it does not exist.
const withLockedBooking = (reference, fn) =>
  prisma.$transaction(async (tx) => fn(tx, await repo.lockByReference(tx, reference)));
const withLockedBookingById = (id, fn) => prisma.$transaction(async (tx) => fn(tx, await repo.lockById(tx, id)));

module.exports = {
  placesLeft,
  validateTravelers,
  createOnlineBooking,
  createAgentBooking,
  getBooking,
  listMine,
  listForStaff,
  countByCustomer,
  popularityByPackage,
  bookingsOnDeparture,
  cancelForDeparture,
  summariesByIds,
  changeTravelers,
  refundQuote,
  cancel,
  expireHolds,
  completeFinishedTrips,
  changeStatus,
  announce,
  getBookingForPayment,
  setCheckoutSession,
  withLockedBooking,
  withLockedBookingById,
  assertMayChange,
  assertStaffMayChangeById,
  findForDocuments,
  findForDocumentsById,
  documentData,
  confirmedDepartingOn,
  roomingList,
  onlineBookingIdsOfBranch,
  invoiceRecord,
  paymentLinkTarget,
  extendHold,
  notePaymentLink,
  paymentLinkView,
  getBookingForPaymentById,
  // ENH-01 (KAN-106): the waiting list (waitlist.js), for M12 and the routes.
  expireWaitlistOffers: (...a) => require('./waitlist').expireOffers(...a),
  priceLinesOf: linesOf,
  quote,
  promoStats,
  findForReview,
  alertContext,
  bookingIdsForPackage,
  reviewContextOf,
  HOLD_MINUTES,
  AGENT_HOLD_HOURS,
  CHANGE_DAYS,
  MSG,
};

