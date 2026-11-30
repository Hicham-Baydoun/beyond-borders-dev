// FR-ADM-01: the audit log is written by ONE listener on the event bus (SRS Section 5.4, rule 2). Modules never call
// it; they emit events, and every event becomes one entry: who (actor), what (action), which record, when.
//
// - actor: the event's `actor` ({ kind, id, name }) when the module knows it; login and password events carry
//   { kind, id } and the name is looked up; timed jobs and the payment provider are "System".
// - Failed logins record the email that was tried, never a password (no event ever carries one).
// - A failure here is logged and never breaks the request that emitted the event (eventBus.on).
const { Events, on } = require('../../lib/eventBus');
const clock = require('../../lib/clock');
const repo = require('./repository');

const accounts = () => require('../m01-accounts/service');

// These repeat booking.status_changed, which already makes one entry per status change (FR-BKG-10).
const SKIP = new Set([Events.BOOKING_CONFIRMED, Events.BOOKING_CANCELLED, Events.BOOKING_EXPIRED, Events.BOOKING_COMPLETED]);

// The record an event is about, most specific first. Bookings are filed under their reference, so staff can
// search the log by the code customers read out on the phone (TC-ADM-02-01).
function recordOf(p) {
  if (p.reference) return { entity: 'booking', entityId: p.reference };
  if (p.bookingId) return { entity: 'booking', entityId: String(p.bookingId) };
  if (p.paymentId) return { entity: 'payment', entityId: String(p.paymentId) };
  if (p.entity) return { entity: p.entity, entityId: p.entityId == null ? null : String(p.entityId) };
  if (p.staffId) return { entity: 'staff', entityId: String(p.staffId) };
  if (p.customerId) return { entity: 'customer', entityId: String(p.customerId) };
  if (p.branchId) return { entity: 'branch', entityId: String(p.branchId) };
  if (p.noticeId) return { entity: 'maintenance', entityId: String(p.noticeId) };
  if (p.kind && p.id) return { entity: p.kind.toLowerCase(), entityId: String(p.id) };
  return { entity: 'system', entityId: null };
}

async function actorOf(event, p) {
  if (p.actor) return { actorType: p.actor.kind ?? 'STAFF', actorId: p.actor.id ?? null, actorName: p.actor.name ?? 'Unknown' };
  if (p.kind && p.id) return { actorType: p.kind, actorId: p.id, actorName: p.name ?? (await accounts().accountName(p.kind, p.id)) ?? `${p.kind.toLowerCase()} #${p.id}` };
  if (event === Events.LOGIN_FAILED && p.email) return { actorType: 'VISITOR', actorId: null, actorName: p.email };
  if (p.customerId && (event === Events.CUSTOMER_REGISTERED || event === Events.CUSTOMER_CONFIRMED)) {
    return { actorType: 'CUSTOMER', actorId: p.customerId, actorName: (await accounts().accountName('CUSTOMER', p.customerId)) ?? `customer #${p.customerId}` };
  }
  return { actorType: 'SYSTEM', actorId: null, actorName: 'System' };
}

// Everything else in the payload, as details. Dates become ISO strings; nested actor is already in its columns.
function detailsOf(p) {
  const rest = { ...p };
  delete rest.actor;
  const details = JSON.parse(JSON.stringify(rest));
  return Object.keys(details).length ? details : null;
}

async function record(event, payload = {}) {
  const who = await actorOf(event, payload);
  await repo.createAuditEntry({ ...who, action: event, ...recordOf(payload), details: detailsOf(payload), createdAt: clock.now() });
}

function listen() {
  for (const event of Object.values(Events)) {
    if (!SKIP.has(event)) on(event, (payload) => record(event, payload));
  }
}

module.exports = { listen, record, recordOf };
