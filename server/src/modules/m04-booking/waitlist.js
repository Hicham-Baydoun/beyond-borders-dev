// ENH-01 (KAN-106): the waiting list of a full departure. Part of M4 (its table is waitlist_entry); other modules
// reach it through service.js.
//
// - A customer joins a departure that has fewer places left than they need. One active entry per departure.
// - When places come back (a booking cancelled, a hold expired), the oldest WAITING entries that fit are OFFERED:
//   their places are held for OFFER_HOURS (placesLeft() counts them as taken for everyone else) and they are emailed
//   a link to the booking form (M8, on waitlist.offered).
// - A booking made by that customer on that departure uses the held places and marks the entry BOOKED.
// - M12 expires unused offers every 10 minutes, which offers the places to the next entries.
const prisma = require('../../lib/prisma');
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');
const { Events, emit, on } = require('../../lib/eventBus');
const { conflict, notFound } = require('../../lib/errors');
const repo = require('./repository');

const catalog = () => require('../m02-catalog/service');
const accounts = () => require('../m01-accounts/service');

const OFFER_HOURS = 12;
const SYSTEM = { kind: 'SYSTEM', name: 'System' };

const MSG = {
  already: 'You are already on the waiting list for this departure. You can see your place on My bookings.',
  notFull: (left) => `This departure still has ${left} ${left === 1 ? 'place' : 'places'} left. Book them now instead.`,
  notOpen: 'This departure can no longer be booked, so it has no waiting list. Choose another date.',
  notFound: 'We could not find this place on the waiting list. Refresh the page and try again.',
  notWaiting: 'This entry is no longer waiting (it was offered places, booked or left). Refresh the waiting list.',
  tooFew: (left, n) =>
    `Only ${left} ${left === 1 ? 'place is' : 'places are'} free, and this customer needs ${n}. Wait until more places come back.`,
  changed: 'This waiting-list entry changed a moment ago. Refresh the page and try again.',
};

const entryDto = (e, extra = {}) => ({
  id: e.id,
  departureId: e.departureId,
  travelers: e.travelers,
  status: e.status,
  offeredAt: e.offeredAt,
  offerExpiresAt: e.offerExpiresAt,
  createdAt: e.createdAt,
  ...extra,
});

// Places left for one departure (FR-SRC-04, with offers counted). `db`: a transaction.
const leftOn = async (departureId, db, opts) =>
  (await repo.placesLeft([departureId], clock.now(), db, opts)).get(departureId) ?? 0;

async function openDepartureOrFail(departureId) {
  const d = await catalog().getDeparture(departureId);
  if (!d) throw notFound('We could not find this departure. Go back to the trip and choose a date again.');
  if (d.status !== 'OPEN' || d.departureDate <= agencyToday() || d.package.status !== 'ACTIVE')
    throw conflict(MSG.notOpen);
  return d;
}

// ---------- Customers ----------

async function join(customer, { departureId, travelers }) {
  await openDepartureOrFail(departureId);
  const left = await leftOn(departureId);
  if (left >= travelers) throw conflict(MSG.notFull(left), { code: 'NOT_FULL', placesLeft: left });
  const entry = await repo.createWaitlistEntry({ departureId, customerId: customer.id, travelers });
  if (!entry) throw conflict(MSG.already, { code: 'ALREADY_WAITING' });
  emit(Events.WAITLIST_JOINED, {
    actor: { kind: 'CUSTOMER', id: customer.id, name: customer.name },
    entity: 'waitlist_entry',
    entityId: entry.id,
    departureId,
    travelers,
  });
  return entryDto(entry, { position: await repo.waitlistPosition(entry) });
}

// My Bookings: active entries first, with their position in the queue and the trip.
async function listMine(customer) {
  const rows = await repo.waitlistForCustomer(customer.id);
  const departures = await catalog().getDepartures([...new Set(rows.map((e) => e.departureId))]);
  const out = [];
  for (const e of rows) {
    const d = departures.get(e.departureId);
    out.push(
      entryDto(e, {
        position: e.status === 'WAITING' ? await repo.waitlistPosition(e) : null,
        departure: d
          ? {
              id: d.id,
              departureDate: d.departureDate,
              returnDate: d.returnDate,
              package: { id: d.package.id, title: d.package.title, destination: d.package.destination },
            }
          : null,
      }),
    );
  }
  return out;
}

async function leave(customer, id) {
  const e = await repo.findWaitlistEntry(id);
  if (!e || e.customerId !== customer.id || !['WAITING', 'OFFERED'].includes(e.status)) throw notFound(MSG.notFound);
  const wasOffered = e.status === 'OFFERED';
  // Only from the status we read: an offer that was booked or expired meanwhile is not overwritten.
  if (!(await repo.moveWaitlistEntry(id, e.status, { status: 'LEFT' }))) throw conflict(MSG.changed);
  emit(Events.WAITLIST_LEFT, {
    actor: { kind: 'CUSTOMER', id: customer.id, name: customer.name },
    entity: 'waitlist_entry',
    entityId: id,
    departureId: e.departureId,
  });
  if (wasOffered) await offerFreedPlaces(e.departureId); // the held places go to the next in line
}

// ---------- Offers ----------

// Null when the entry is no longer WAITING (the customer left meanwhile): no offer, no email.
async function makeOffer(tx, entry, actor) {
  const now = clock.now();
  const offerExpiresAt = new Date(now.getTime() + OFFER_HOURS * 3_600_000);
  if (!(await repo.moveWaitlistEntry(entry.id, 'WAITING', { status: 'OFFERED', offeredAt: now, offerExpiresAt }, tx)))
    return null;
  return {
    entryId: entry.id,
    customerId: entry.customerId,
    departureId: entry.departureId,
    travelers: entry.travelers,
    offerExpiresAt,
    actor,
  };
}

const announceOffers = (offers) => {
  for (const o of offers) emit(Events.WAITLIST_OFFERED, { ...o, entity: 'waitlist_entry', entityId: o.entryId });
};

// Places came back on this departure: offer them, oldest entry first, to every WAITING entry that fits. Under the
// departure's row lock, so two cancellations at once can't offer the same places twice.
async function offerFreedPlaces(departureId) {
  // Nothing to offer on a departure that can no longer be booked (cancelled by the agency, left, archived).
  const d = await catalog().getDeparture(departureId);
  if (!d || d.status !== 'OPEN' || d.departureDate <= agencyToday() || d.package.status !== 'ACTIVE') return 0;
  const offers = await prisma.$transaction(async (tx) => {
    if (!(await repo.lockDeparture(tx, departureId))) return [];
    let left = await leftOn(departureId, tx);
    const made = [];
    for (const e of await repo.waitingEntries(departureId, tx)) {
      if (left <= 0) break;
      if (e.travelers > left) continue; // "the first entry that fits"
      const offer = await makeOffer(tx, e, SYSTEM);
      if (!offer) continue;
      made.push(offer);
      left -= e.travelers;
    }
    return made;
  });
  announceOffers(offers);
  return offers.length;
}

// M12, every 10 minutes: offers not used in time become EXPIRED and their places go to the next entries. Every
// departure with someone waiting is checked too, so places a failed run left unoffered are offered on the next one.
async function expireOffers() {
  const expired = await repo.expireWaitlistOffers(clock.now());
  for (const e of expired)
    emit(Events.WAITLIST_EXPIRED, {
      actor: SYSTEM,
      entity: 'waitlist_entry',
      entityId: e.id,
      departureId: e.departureId,
    });
  let offered = 0;
  const departures = new Set([...expired.map((e) => e.departureId), ...(await repo.departuresWithWaiting())]);
  for (const departureId of departures) {
    offered += await offerFreedPlaces(departureId).catch((err) => {
      console.error(`Waiting-list offers for departure ${departureId} failed; retried on the next run.`, err.message);
      return 0;
    });
  }
  return { expired: expired.length, offered };
}

// ---------- Staff ----------

// Branch staff see their branch's customers only (a super admin: everyone); the positions stay those of the whole
// list.
async function forDeparture(departureId, user) {
  const rows = await repo.waitlistForDeparture(departureId);
  const customers = await accounts().customersByIds([...new Set(rows.map((e) => e.customerId))]);
  let position = 0;
  return rows
    .map((e) => {
      const c = customers.get(e.customerId);
      return {
        c,
        entry: entryDto(e, {
          position: e.status === 'WAITING' ? (position += 1) : null,
          customer: c ? { id: c.id, fullName: c.fullName, email: c.email, phone: c.phone } : null,
        }),
      };
    })
    .filter(({ c }) => (c ? accounts().seesCustomer(user, c) : accounts().branchScope(user) === null))
    .map(({ entry }) => entry);
}

// An agent offers the places by hand (for example to a phone customer), in any order, if they are free. Only to a
// customer of their branch (another branch's entry is 404).
async function offerByHand(staff, id) {
  const e = await repo.findWaitlistEntry(id);
  if (!e) throw notFound(MSG.notFound);
  const c = (await accounts().customersByIds([e.customerId])).get(e.customerId);
  if (c ? !accounts().seesCustomer(staff, c) : accounts().branchScope(staff) !== null) throw notFound(MSG.notFound);
  if (e.status !== 'WAITING') throw conflict(MSG.notWaiting);
  await openDepartureOrFail(e.departureId); // never invite to a cancelled, departed or archived trip
  const offer = await prisma.$transaction(async (tx) => {
    await repo.lockDeparture(tx, e.departureId);
    const left = await leftOn(e.departureId, tx);
    if (left < e.travelers) throw conflict(MSG.tooFew(left, e.travelers));
    const made = await makeOffer(tx, e, staff);
    if (!made) throw conflict(MSG.notWaiting);
    return made;
  });
  announceOffers([offer]);
  return entryDto({ ...e, status: 'OFFERED', offeredAt: clock.now(), offerExpiresAt: offer.offerExpiresAt });
}

// ---------- Listeners: places came back ----------

function listen() {
  const freed = async ({ bookingId }) => {
    const b = await repo.findById(bookingId);
    if (b) await offerFreedPlaces(b.departureId);
  };
  on(Events.BOOKING_CANCELLED, freed);
  on(Events.BOOKING_EXPIRED, freed);
  // A booking through an offer may use fewer places than were held: the rest go to the next entry.
  on(Events.BOOKING_CREATED, (p) => (p.usedWaitlistOffer ? freed(p) : null));
}

module.exports = {
  join,
  listMine,
  leave,
  offerFreedPlaces,
  expireOffers,
  forDeparture,
  offerByHand,
  listen,
  OFFER_HOURS,
  MSG,
};
