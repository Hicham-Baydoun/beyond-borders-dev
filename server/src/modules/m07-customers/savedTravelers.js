// ENH-07 (KAN-112): saved travelers in the customer account. M7's service.js exports these; other modules call them
// there. Passports are encrypted like a booking's travelers (NFR-SEC-03) and leave the server only through
// toTravelerDto(): customers see **372, staff the full number.
//
// A booking never points at a saved traveler: it copies the details into its own traveler rows, so editing or
// deleting a saved traveler never changes a booking.
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');
const { decrypt } = require('../../lib/crypto');
const { normalizePassportNo, protectPassport, toTravelerDto } = require('../../lib/passport');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const { MAX_SAVED_TRAVELERS } = require('@bb/shared');
const repo = require('./repository');

const REMINDER_MONTHS = 6;

const MSG = {
  notFound: 'This saved traveler is no longer in the account. Refresh the page.',
  full: `An account keeps at most ${MAX_SAVED_TRAVELERS} saved travelers. Delete one you no longer need, then add this one.`,
  futureBirth: "The date of birth can't be in the future.",
  expired: "This passport has expired. Enter the new passport's details.",
  gone: 'This saved traveler is no longer in the account. Type the passport number.',
};

const fieldError = (field, message) => badRequest(message, { [field]: [message] });
const day = (iso) => new Date(`${iso}T00:00:00Z`);
const iso = (date) => date.toISOString().slice(0, 10);

// 'YYYY-MM-DD' plus n calendar months; the 31st becomes the month's last day (31 Aug + 6 months = 28 or 29 Feb).
function addMonths(isoDate, n) {
  const [y, m, d] = isoDate.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1 + n, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return iso(first);
}

// role: who is looking. Dates as 'YYYY-MM-DD', for the forms' date fields.
const savedDto = (row, role) => ({ ...toTravelerDto(row, role), dateOfBirth: iso(row.dateOfBirth), passportExpiry: iso(row.passportExpiry) });

function checkDates({ dateOfBirth, passportExpiry }) {
  const today = agencyToday();
  if (dateOfBirth > today) throw fieldError('dateOfBirth', MSG.futureBirth);
  if (passportExpiry < today) throw fieldError('passportExpiry', MSG.expired);
}

const samePassport = (row, passportNo) => decrypt(row.passportNoEncrypted) === normalizePassportNo(passportNo);

// What changes on a saved row. A new passport number or expiry date is a new passport: its reminder can go out again.
function changesFor(row, t) {
  const data = { fullName: t.fullName, dateOfBirth: day(t.dateOfBirth), passportExpiry: day(t.passportExpiry) };
  const newNumber = Boolean(t.passportNo) && !samePassport(row, t.passportNo);
  if (newNumber) Object.assign(data, protectPassport(t.passportNo));
  if (newNumber || iso(row.passportExpiry) !== t.passportExpiry) data.expiryReminderSentAt = null;
  const same = row.fullName === data.fullName && iso(row.dateOfBirth) === t.dateOfBirth && !('expiryReminderSentAt' in data) && !newNumber;
  return same ? null : data;
}

const newRow = (customerId, t, now) => ({
  customerId,
  fullName: t.fullName,
  dateOfBirth: day(t.dateOfBirth),
  passportExpiry: day(t.passportExpiry),
  ...protectPassport(t.passportNo),
  createdAt: now,
  updatedAt: now,
});

// ---------- the customer's profile page ----------

async function list(customerId, role = 'CUSTOMER') {
  return (await repo.listSaved(customerId)).map((row) => savedDto(row, role));
}

async function add(customerId, input) {
  checkDates(input);
  const [row] = await repo.createUnderLimit(customerId, [newRow(customerId, input, clock.now())], MAX_SAVED_TRAVELERS);
  if (!row) throw conflict(MSG.full);
  return savedDto(row, 'CUSTOMER');
}

// input.passportNo empty: the saved number stays.
async function update(customerId, id, input) {
  checkDates(input);
  const before = await repo.findSaved(customerId, id);
  if (!before) throw notFound(MSG.notFound);
  const data = changesFor(before, input);
  if (data && !(await repo.updateSaved(customerId, id, { ...data, updatedAt: clock.now() })).count) throw notFound(MSG.notFound);
  return savedDto(data ? await repo.findSaved(customerId, id) : before, 'CUSTOMER');
}

async function remove(customerId, id) {
  if (!(await repo.deleteSaved(customerId, id)).count) throw notFound(MSG.notFound);
}

// ---------- bookings (M4) ----------

// Travelers picked from the customer's saved ones (savedTravelerId) get the saved passport number when none was
// typed. A saved traveler of another customer is never found, so it can't lend its passport to this booking.
async function withSavedPassports(customerId, travelers) {
  const ids = travelers.map((t) => t.savedTravelerId).filter(Boolean);
  if (!ids.length) return travelers;
  const saved = new Map((await repo.findSavedByIds(customerId, ids)).map((row) => [row.id, row]));
  return travelers.map((t, i) => {
    if (!t.savedTravelerId) return t;
    const row = saved.get(t.savedTravelerId);
    if (!row) throw fieldError(`travelers.${i}.passportNo`, MSG.gone);
    return t.passportNo ? t : { ...t, passportNo: decrypt(row.passportNoEncrypted) };
  });
}

// "Save these travelers for next time", after the booking is made. A traveler picked from the saved ones updates
// it; one with the same name and date of birth as a saved one updates that one; the others are added while there
// is room. travelers: with their passport numbers (withSavedPassports). Returns { saved, notSaved }.
async function saveFromBooking(customerId, travelers) {
  const existing = await repo.listSaved(customerId);
  const keyOf = (name, dateOfBirth) => `${name.trim().toLowerCase()}|${dateOfBirth}`;
  const byId = new Map(existing.map((row) => [row.id, row]));
  const byKey = new Map(existing.map((row) => [keyOf(row.fullName, iso(row.dateOfBirth)), row]));
  const now = clock.now();
  const added = new Map();
  let updated = 0;
  for (const t of travelers) {
    const key = keyOf(t.fullName, t.dateOfBirth);
    const match = (t.savedTravelerId && byId.get(t.savedTravelerId)) || byKey.get(key);
    if (match) {
      const data = changesFor(match, t);
      if (data) await repo.updateSaved(customerId, match.id, { ...data, updatedAt: now });
      updated += 1;
    } else if (!added.has(key)) {
      added.set(key, newRow(customerId, t, now));
    }
  }
  const created = await repo.createUnderLimit(customerId, [...added.values()], MAX_SAVED_TRAVELERS);
  return { saved: updated + created.length, notSaved: added.size - created.length };
}

// ---------- passport reminders (M8, daily) and account deletion (M1) ----------

// Saved passports that expire within 6 months (and not before today) whose reminder has not gone out yet.
async function passportsToRemind(today = agencyToday()) {
  const rows = await repo.passportsToRemind(day(today), day(addMonths(today, REMINDER_MONTHS)));
  return rows.map((row) => ({
    id: row.id,
    customerId: row.customerId,
    fullName: row.fullName,
    passportLast3: row.passportLast3,
    passportExpiry: iso(row.passportExpiry),
    updatedAt: row.updatedAt, // for markPassportReminded
  }));
}
// traveler: as passportsToRemind returned it. A passport changed since then is not marked: its reminder can still go.
const markPassportReminded = ({ id, updatedAt }) => repo.markReminded(id, updatedAt, clock.now());

// db: M1's transaction when the customer closes their account.
const removeAllFor = (customerId, db) => repo.deleteAllSaved(customerId, db);

module.exports = {
  list,
  add,
  update,
  remove,
  withSavedPassports,
  saveFromBooking,
  passportsToRemind,
  markPassportReminded,
  removeAllFor,
  addMonths,
  MAX_SAVED_TRAVELERS,
  REMINDER_MONTHS,
};
