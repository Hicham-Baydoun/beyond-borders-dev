// M11 Administration and Audit: business rules. Other modules call these functions, never the repository.
const clock = require('../../lib/clock');
const { localTime, agencyDayStart, addDays } = require('../../lib/agencyTime');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const repo = require('./repository');

// ---------- Maintenance notices (NFR-AVA-01) ----------
// Planned maintenance is announced at least 24 hours ahead and happens between 00:00 and 06:00
// in the agency's time zone (env.TIME_ZONE, Asia/Beirut). Downtime inside an announced window does
// not count against the 99% monthly availability target (432 minutes in a 30-day month).

const NOTICE_HOURS = 24;
const WINDOW_END_MINUTES = 6 * 60; // 06:00
const BANNER_DAYS = 7; // the site banner shows maintenance that starts within the next week
const HOUR = 3_600_000;

// True when [start, end] lies inside 00:00-06:00 of one local night.
function insideNightWindow(start, end) {
  const s = localTime(start);
  const e = localTime(end);
  return s.date === e.date && s.minutes < WINDOW_END_MINUTES && e.minutes <= WINDOW_END_MINUTES;
}

const MSG = {
  order: 'The end time must be after the start time.',
  notice: `Announce maintenance at least ${NOTICE_HOURS} hours before it starts. Choose a later night.`,
  window: 'Maintenance must start and end between 00:00 and 06:00 (agency time) on the same night.',
  notFound: 'We could not find this maintenance notice. Refresh the list and try again.',
  cancelled: 'This maintenance was cancelled, so there is nothing to record.',
  alreadyStarted: 'This maintenance has already started, so it can no longer be cancelled. Record the actual times instead.',
};

// TC-AVA-01-02: the notice for Mar. 10, 01:00-02:00 must exist by Mar. 9, 01:00.
async function scheduleMaintenance({ startsAt, endsAt, message }, actor) {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  const now = clock.now();
  if (end <= start) throw badRequest(MSG.order, { endsAt: [MSG.order] });
  if (start.getTime() - now.getTime() < NOTICE_HOURS * HOUR) throw badRequest(MSG.notice, { startsAt: [MSG.notice] });
  if (!insideNightWindow(start, end)) throw badRequest(MSG.window, { startsAt: [MSG.window] });
  const notice = await repo.createNotice({ startsAt: start, endsAt: end, message, createdById: actor.id, createdAt: now });
  emit(Events.MAINTENANCE_SCHEDULED, { actor, noticeId: notice.id, startsAt: start, endsAt: end });
  return notice;
}

const listMaintenance = () => repo.listNotices();

// For the site-wide banner: not cancelled, not ended, and starting within a week.
function upcomingMaintenance() {
  const now = clock.now();
  return repo.listUpcomingNotices(now, new Date(now.getTime() + BANNER_DAYS * 24 * HOUR));
}

async function findNoticeOrFail(id) {
  const notice = await repo.findNotice(id);
  if (!notice) throw notFound(MSG.notFound);
  return notice;
}

async function cancelMaintenance(id) {
  const notice = await findNoticeOrFail(id);
  if (notice.cancelledAt) return notice;
  if (notice.startsAt <= clock.now()) throw conflict(MSG.alreadyStarted);
  return repo.updateNotice(id, { cancelledAt: clock.now() });
}

// The maintenance log: what really happened, and whether it stayed inside the rules
// (for the monthly availability report, TC-AVA-01-02).
async function recordActualMaintenance(id, { actualStart, actualEnd }) {
  const notice = await findNoticeOrFail(id);
  if (notice.cancelledAt) throw conflict(MSG.cancelled);
  const start = new Date(actualStart);
  const end = new Date(actualEnd);
  if (end <= start) throw badRequest(MSG.order, { actualEnd: [MSG.order] });
  const updated = await repo.updateNotice(id, { actualStart: start, actualEnd: end });
  return {
    notice: updated,
    insideNightWindow: insideNightWindow(start, end),
    insideAnnouncedWindow: start >= notice.startsAt && end <= notice.endsAt,
  };
}

// ---------- Cancellation policy (Table 20) ----------
// A booking keeps the policy that was in force when it was CREATED (FR-ADM-04): a later change never
// lowers or raises the refund of an existing booking.

// SRS Table 20, used only if the table is empty (a fresh database before `db:seed`).
const DEFAULT_RULES = Object.freeze([
  { minDaysBefore: 30, maxDaysBefore: null, refundPercent: 90 },
  { minDaysBefore: 15, maxDaysBefore: 29, refundPercent: 50 },
  { minDaysBefore: 0, maxDaysBefore: 14, refundPercent: 0 },
]);

async function rulesFor(bookingCreatedAt) {
  const rows = await repo.findRulesAt(bookingCreatedAt);
  const rules = rows.length ? rows : DEFAULT_RULES;
  return rules.map(({ minDaysBefore, maxDaysBefore, refundPercent }) => ({ minDaysBefore, maxDaysBefore, refundPercent }));
}

// FR-ADM-04: the current policy and its history. Each set: { validFrom, rules }. The SRS default is shown as
// the current policy on a database that has none yet.
async function getPolicy() {
  const rows = await repo.listAllRules();
  const sets = [];
  for (const r of rows) {
    const key = r.validFrom.getTime();
    if (!sets.length || sets[sets.length - 1].validFrom.getTime() !== key) sets.push({ validFrom: r.validFrom, rules: [] });
    sets[sets.length - 1].rules.push({ minDaysBefore: r.minDaysBefore, maxDaysBefore: r.maxDaysBefore, refundPercent: r.refundPercent });
  }
  const now = clock.now();
  const current = sets.find((s) => s.validFrom <= now) ?? { validFrom: null, rules: DEFAULT_RULES.map((r) => ({ ...r })) };
  return { current, history: sets };
}

// FR-ADM-04: a change inserts a new full set valid from now. Bookings made before keep the old rules (rulesFor).
// rules: validated by cancellationPolicySchema (no gaps, no overlaps, 0-100%).
async function setPolicy(rules, actor) {
  const validFrom = clock.now();
  const sorted = [...rules].sort((a, b) => b.minDaysBefore - a.minDaysBefore);
  await repo.createRuleSet(sorted, validFrom);
  emit(Events.POLICY_CHANGED, { actor, entity: 'cancellation_policy', entityId: validFrom.toISOString(), rules: sorted });
  return getPolicy();
}

// ---------- Branch expenses (BRN-05) ----------
// Branch administrators add, change and delete their own branch's expenses (the branch always comes from their
// account, never from the request); a super admin works with every branch. Other branches' expenses look like
// they do not exist (404). Every change is an audit event.

const accounts = () => require('../m01-accounts/service');

Object.assign(MSG, {
  expenseNotFound: 'We could not find this expense. Refresh the list and try again.',
  expenseBranch: 'Choose the branch this expense belongs to.',
});

const ym = (d) => d.toISOString().slice(0, 7);
const expenseDto = (e) => ({
  id: e.id,
  branch: e.branch,
  month: ym(e.month),
  category: e.category,
  amount: e.amount.toFixed(2),
  note: e.note,
  createdBy: e.createdBy?.fullName ?? null,
  createdAt: e.createdAt,
  updatedAt: e.updatedAt,
});

async function listExpenses(actor, { branchId, from, to } = {}) {
  const scope = accounts().branchScope(actor);
  return (await repo.listExpenses({ branchId: scope ?? branchId, from, to })).map(expenseDto);
}

async function addExpense(actor, { branchId, month, category, amount, note }) {
  const branch = await accounts().branchFor(actor, branchId, MSG.expenseBranch);
  const e = await repo.createExpense({ branchId: branch, month: repo.monthDate(month), category, amount, note: note ?? null, createdById: actor.id });
  emit(Events.EXPENSE_ADDED, { actor, entity: 'expense', entityId: e.id, branchId: branch, month, category, amount: e.amount.toFixed(2) });
  return expenseDto(e);
}

async function findMyExpense(id, actor) {
  const e = await repo.findExpense(id);
  const scope = accounts().branchScope(actor);
  if (!e || (scope !== null && e.branchId !== scope)) throw notFound(MSG.expenseNotFound);
  return e;
}

async function updateExpense(id, changes, actor) {
  const before = await findMyExpense(id, actor);
  const data = { ...changes, ...(changes.month && { month: repo.monthDate(changes.month) }) };
  const e = await repo.updateExpense(id, data);
  emit(Events.EXPENSE_CHANGED, { actor, entity: 'expense', entityId: id, branchId: before.branchId, from: expenseDto(before), to: expenseDto(e) });
  return expenseDto(e);
}

async function deleteExpense(id, actor) {
  const before = await findMyExpense(id, actor);
  await repo.deleteExpense(id);
  emit(Events.EXPENSE_DELETED, { actor, entity: 'expense', entityId: id, branchId: before.branchId, expense: expenseDto(before) });
}

// For M10 reports: [{ branchId, month: 'YYYY-MM', total: '1200.00' }] for months from..to ('YYYY-MM').
async function getExpenseTotals({ from, to, branchId }) {
  const rows = await repo.expenseTotals({ from, to, branchId });
  return rows.map((r) => ({ branchId: r.branchId, month: ym(r.month), total: r._sum.amount.toFixed(2) }));
}

// ---------- Audit log viewer (FR-ADM-02) ----------
// Read only: there is no route that changes or deletes an entry, and the database refuses it too.

const AUDIT_PAGE_SIZE = 50;

// filter: { actor, action, entity, entityId, from, to ('YYYY-MM-DD', agency days, both inclusive), page }.
async function listAudit({ page = 1, from, to, ...filter } = {}) {
  const { total, rows } = await repo.listAudit(
    { ...filter, from: from ? agencyDayStart(from) : undefined, to: to ? agencyDayStart(addDays(to, 1)) : undefined },
    { page, pageSize: AUDIT_PAGE_SIZE },
  );
  return {
    entries: rows.map((r) => ({ ...r, id: String(r.id) })), // BigInt ids travel as strings
    page,
    pageSize: AUDIT_PAGE_SIZE,
    total,
    pages: Math.max(1, Math.ceil(total / AUDIT_PAGE_SIZE)),
  };
}

// ---------- Settings (ENH-09, KAN-114) ----------
// Booleans stored as 'true' / 'false' in system_setting. Unknown or missing keys use their default.
const SETTINGS = {
  reviewEmails: { key: 'review_emails', default: true }, // the review request after a trip, and its reminder
  // ENH-06 (KAN-111): how long an agent may extend a booking's hold for a payment link, in hours.
  paymentLinkHoldHours: { key: 'payment_link_hold_hours', default: 24, int: true },
};
const parse = (x, raw) => (x.int ? Number.parseInt(raw, 10) || x.default : raw === 'true');

async function getSettings() {
  const rows = new Map((await repo.getSettings(Object.values(SETTINGS).map((x) => x.key))).map((r) => [r.key, r.value]));
  return Object.fromEntries(Object.entries(SETTINGS).map(([name, x]) => [name, rows.has(x.key) ? parse(x, rows.get(x.key)) : x.default]));
}

async function updateSettings(changes, staff) {
  for (const [name, value] of Object.entries(changes)) {
    const x = SETTINGS[name];
    if (x) await repo.putSetting(x.key, x.int ? String(value) : String(Boolean(value)));
  }
  emit(Events.SETTINGS_CHANGED, { actor: staff, entity: 'settings', changes });
  return getSettings();
}

module.exports = {
  getSettings,
  updateSettings,
  listExpenses,
  addExpense,
  updateExpense,
  deleteExpense,
  getExpenseTotals,
  getPolicy,
  setPolicy,
  listAudit,
  rulesFor,
  DEFAULT_RULES,
  scheduleMaintenance,
  listMaintenance,
  upcomingMaintenance,
  cancelMaintenance,
  recordActualMaintenance,
  insideNightWindow,
};
