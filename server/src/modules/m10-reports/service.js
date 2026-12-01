// M10 Reports: business rules. Other modules call these functions, never the repository.
//
// overview(): the figures on the staff dashboard (/admin). Super admins see the whole company and every
// branch; a branch administrator sees only their own branch. Profit comes from the profit report (BRN-04).
const env = require('../../config/env');
const { agencyToday } = require('../../lib/agencyTime');
const accounts = require('../m01-accounts/service');
const catalog = require('../m02-catalog/service');
const admin = require('../m11-admin/service');
const { Prisma } = require('@prisma/client');
const repo = require('./repository');

const D = Prisma.Decimal;
const money = (v) => new D(v).toFixed(2);

const pad = (n) => String(n).padStart(2, '0');
const lastDayOf = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(); // m: 1-12

// period: 'month' (this month so far), 'lastMonth' (all of last month) or 'year' (this year so far).
function periodRange(period, today) {
  const [y, m] = today.split('-').map(Number);
  if (period === 'lastMonth') {
    const ly = m === 1 ? y - 1 : y;
    const lm = m === 1 ? 12 : m - 1;
    return { from: `${ly}-${pad(lm)}-01`, to: `${ly}-${pad(lm)}-${pad(lastDayOf(ly, lm))}` };
  }
  if (period === 'year') return { from: `${y}-01-01`, to: today };
  return { from: `${y}-${pad(m)}-01`, to: today };
}


async function overview(user, { period }) {
  const today = agencyToday();
  const range = periodRange(period, today);
  const isSuper = accounts.branchScope(user) === null;

  const [teams, profitReport, departuresNext30Days] = await Promise.all([
    accounts.branchTeams(user),
    profit(user, range),
    repo.departuresSoon(today, 30),
  ]);
  const byBranch = new Map(profitReport.rows.map((r) => [r.branchId, r]));
  const t = profitReport.totals;

  const open = teams.branches.filter((b) => b.active);
  const sum = (key) => open.reduce((n, b) => n + b[key], 0);

  return {
    scope: isSuper ? 'COMPANY' : 'BRANCH',
    period: { key: period, ...range, timeZone: env.TIME_ZONE },
    // The company for head office; their own branch for a branch administrator.
    money: { sales: t.sales, refunds: t.refunds, revenue: t.revenue, paidBookings: t.paidBookings, currency: 'USD' },
    profit: { tripCosts: t.tripCosts, grossProfit: t.grossProfit, expenses: t.expenses, netProfit: t.netProfit, costMissing: t.costMissing },
    team: {
      openBranches: open.length,
      superAdmins: teams.superAdmins,
      administrators: sum('administrators'),
      agents: sum('agents'),
      invitationsPending: sum('invitationsPending'),
    },
    departuresNext30Days,
    branches: teams.branches.map((b) => ({
      id: b.id,
      name: b.name,
      city: b.city,
      active: b.active,
      administrators: b.administrators,
      agents: b.agents,
      invitationsPending: b.invitationsPending,
      sales: byBranch.get(b.id)?.sales ?? '0.00',
      netProfit: byBranch.get(b.id)?.netProfit ?? '0.00',
    })),
    online: isSuper ? byBranch.get(null) ?? null : null,
  };
}

// ---------- Reports (FR-REP-01..03, BRN-04) ----------
// Who sees what: a branch administrator always gets their own branch, whatever they ask for; a super admin gets
// every branch, or one branch, or only online bookings ('online').
function reportBranch(user, requested) {
  const scope = accounts.branchScope(user);
  if (scope !== null) return { only: scope };
  if (requested === 'online') return { only: null };
  return requested ? { only: Number(requested) } : undefined;
}

const GROUP_LABEL = { agent: 'Agent', day: 'Day', month: 'Month', destination: 'Destination' };

// FR-REP-01. Returns { title, period, columns, rows, totals, empty } (the same shape every report export uses).
async function sales(user, { groupBy = 'month', from, to, branchId, promoCodeId }) {
  const lines = await repo.salesLines({ from, to, groupBy, branch: reportBranch(user, branchId), promoCodeId, timeZone: env.TIME_ZONE });
  // ENH-04: extras are shown apart, as the part of sales that came from extras (sales still add up to the total).
  const rows = lines.map((l) => ({ key: l.key, bookings: l.bookings, sales: money(l.sales), extras: money(l.extras), refunds: money(l.refunds) }));
  const sum = (k) => rows.reduce((t, r) => t.plus(r[k]), new D(0)).toFixed(2);
  return {
    title: groupBy === 'agent' ? 'Sales by agent' : 'Sales report',
    period: { from, to, timeZone: env.TIME_ZONE },
    groupBy,
    columns: [
      { key: 'key', label: GROUP_LABEL[groupBy] },
      { key: 'bookings', label: 'Confirmed bookings', align: 'right' },
      { key: 'sales', label: 'Sales', align: 'right', money: true },
      { key: 'extras', label: 'Of which extras', align: 'right', money: true },
      { key: 'refunds', label: 'Refunds', align: 'right', money: true },
    ],
    rows,
    totals: { key: 'Total', bookings: rows.reduce((n, r) => n + r.bookings, 0), sales: sum('sales'), extras: sum('extras'), refunds: sum('refunds') },
    empty: rows.length ? null : 'No sales in this period.',
  };
}

// ---------- BRN-04: profit and loss by branch ----------
// Revenue = sales - completed refunds (payments dated in the period). Trip costs = travelers of bookings confirmed
// in the period x their departure's cost per traveler (M2); bookings whose departure has no cost yet are counted
// as "cost missing", so nobody trusts an incomplete profit. Expenses = BRN-05 totals for the months in the period
// (M11). Gross profit = revenue - trip costs; net profit = gross profit - expenses. One line per branch, plus
// "Online" (bookings made on the website, no branch, so no expenses), and a company total.
const monthsOf = (from, to) => ({ from: String(from).slice(0, 7), to: String(to).slice(0, 7) });

async function profit(user, { from, to, branchId }) {
  const branch = reportBranch(user, branchId);
  const [moneyRows, travelerRows, expenseRows, branches] = await Promise.all([
    repo.moneyByBranch({ from, to, branch, timeZone: env.TIME_ZONE }),
    repo.travelersByBranchAndDeparture({ from, to, branch, timeZone: env.TIME_ZONE }),
    branch?.only === null ? [] : admin.getExpenseTotals({ ...monthsOf(from, to), branchId: branch?.only }),
    accounts.listBranches(user),
  ]);
  const costs = await catalog.getDepartureCosts([...new Set(travelerRows.map((r) => r.departureId))]);

  const line = (branchId, name) => ({ branchId, key: name, sales: new D(0), extras: new D(0), refunds: new D(0), tripCosts: new D(0), expenses: new D(0), costMissing: 0, paidBookings: 0 });
  const lines = new Map();
  const get = (id) => lines.get(id);
  // Which lines to show: the branches in scope, plus Online for head office.
  for (const b of branches) if (branch === undefined || branch.only === b.id) lines.set(b.id, line(b.id, b.name));
  if (branch === undefined || branch.only === null) lines.set(null, line(null, 'Online'));

  for (const r of moneyRows) if (get(r.branchId)) Object.assign(get(r.branchId), { sales: new D(r.sales), extras: new D(r.extras), refunds: new D(r.refunds) });
  for (const r of travelerRows) {
    const l = get(r.branchId);
    if (!l) continue;
    const cost = costs.get(r.departureId);
    if (cost === null || cost === undefined) l.costMissing += r.travelers;
    else l.tripCosts = l.tripCosts.plus(new D(cost).times(r.travelers));
  }
  for (const e of expenseRows) if (get(e.branchId)) get(e.branchId).expenses = get(e.branchId).expenses.plus(e.total);

  const finish = (l) => {
    const revenue = l.sales.minus(l.refunds);
    const gross = revenue.minus(l.tripCosts);
    return {
      branchId: l.branchId,
      key: l.key,
      sales: l.sales.toFixed(2),
      extras: l.extras.toFixed(2), // ENH-04: extras revenue, already inside sales
      refunds: l.refunds.toFixed(2),
      revenue: revenue.toFixed(2),
      tripCosts: l.tripCosts.toFixed(2),
      grossProfit: gross.toFixed(2),
      expenses: l.expenses.toFixed(2),
      netProfit: gross.minus(l.expenses).toFixed(2),
      costMissing: l.costMissing,
      note: l.costMissing ? `Cost missing for ${l.costMissing} traveler${l.costMissing === 1 ? '' : 's'}` : '',
    };
  };
  const rows = [...lines.values()].map(finish);
  const sum = (k) => rows.reduce((t, r) => t.plus(r[k]), new D(0)).toFixed(2);
  const totals = {
    key: 'Company total',
    sales: sum('sales'),
    extras: sum('extras'),
    refunds: sum('refunds'),
    revenue: sum('revenue'),
    tripCosts: sum('tripCosts'),
    grossProfit: sum('grossProfit'),
    expenses: sum('expenses'),
    netProfit: sum('netProfit'),
    costMissing: rows.reduce((n, r) => n + r.costMissing, 0),
    paidBookings: undefined,
  };
  totals.note = totals.costMissing ? `Cost missing for ${totals.costMissing} travelers` : '';
  const company = await repo.moneyBetween(from, to, env.TIME_ZONE);
  totals.paidBookings = branch === undefined ? company.paidBookings : undefined;
  return {
    title: 'Profit and loss by branch',
    period: { from, to, timeZone: env.TIME_ZONE },
    columns: [
      { key: 'key', label: 'Branch' },
      { key: 'sales', label: 'Sales', align: 'right', money: true },
      { key: 'refunds', label: 'Refunds', align: 'right', money: true },
      { key: 'revenue', label: 'Revenue', align: 'right', money: true },
      { key: 'tripCosts', label: 'Trip costs', align: 'right', money: true },
      { key: 'grossProfit', label: 'Gross profit', align: 'right', money: true },
      { key: 'expenses', label: 'Expenses', align: 'right', money: true },
      { key: 'netProfit', label: 'Net profit', align: 'right', money: true },
      { key: 'note', label: 'Notes' },
    ],
    rows,
    totals,
    empty: rows.length ? null : 'No branches in this report.',
  };
}

const METHOD = { CARD: 'Card', CASH: 'Cash', BANK_TRANSFER: 'Bank transfer' };
const REFUND_STATUS = { PENDING: 'Pending', COMPLETED: 'Completed' };

// FR-REP-02: one line per cancelled booking; totals = refunds completed and refunds still pending.
async function cancellations(user, { from, to, branchId }) {
  const lines = await repo.cancellationLines({ from, to, branch: reportBranch(user, branchId), timeZone: env.TIME_ZONE });
  const rows = lines.map((l) => ({
    key: l.reference,
    customer: l.customer,
    cancelledOn: l.cancelledOn,
    reason: l.reason ?? '',
    refund: l.amount === null ? '0.00' : money(l.amount),
    method: l.method ? METHOD[l.method] : '',
    refundStatus: l.refundStatus ? REFUND_STATUS[l.refundStatus] : 'No refund',
  }));
  const total = (status) => rows.filter((r) => r.refundStatus === status).reduce((t, r) => t.plus(r.refund), new D(0)).toFixed(2);
  return {
    title: 'Cancellations and refunds',
    period: { from, to, timeZone: env.TIME_ZONE },
    columns: [
      { key: 'key', label: 'Booking' },
      { key: 'customer', label: 'Customer' },
      { key: 'cancelledOn', label: 'Cancelled on' },
      { key: 'reason', label: 'Reason' },
      { key: 'refund', label: 'Refund', align: 'right', money: true },
      { key: 'method', label: 'Method' },
      { key: 'refundStatus', label: 'Refund status' },
    ],
    rows,
    totals: { key: 'Total', customer: '', cancelledOn: '', reason: '', refund: total('Completed'), method: '', refundStatus: `Refunded ${total('Completed')}, pending ${total('Pending')}` },
    refunded: total('Completed'),
    pending: total('Pending'),
    empty: rows.length ? null : 'No cancellations in this period.',
  };
}

async function occupancy(user, { from, to, branchId }) {
  const branch = reportBranch(user, branchId);
  const lines = await repo.occupancyLines({ from, to, today: agencyToday(), now: require('../../lib/clock').now(), branch });
  const rows = lines.map(row => ({ ...row, percent: Math.round(row.taken * 100 / row.capacity) + '%',
    opportunity: row.days <= 30 && row.taken * 2 < row.capacity ? 'Consider a discount' : '' }));
  const taken = rows.reduce((n, r) => n + r.taken, 0);
  const capacity = rows.reduce((n, r) => n + r.capacity, 0);
  return { title: branch ? 'Departure occupancy — places booked in this branch' : 'Departure occupancy',
    period: { from, to, timeZone: env.TIME_ZONE }, columns: [
      { key: 'key', label: 'Package' }, { key: 'date', label: 'Departure' }, { key: 'taken', label: 'Taken' },
      { key: 'capacity', label: 'Capacity' }, { key: 'percent', label: 'Full' }, { key: 'days', label: 'Days away' },
      { key: 'opportunity', label: 'Action' } ], rows,
    totals: { key: 'Total', taken, capacity, percent: capacity ? Math.round(taken * 100 / capacity) + '%' : '0%' },
    empty: 'No upcoming departures in this period.' };
}

module.exports = { occupancy, overview, periodRange , sales, cancellations, profit, reportBranch };
