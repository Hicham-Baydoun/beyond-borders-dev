// M10 Reports: business rules. Other modules call these functions, never the repository.
//
// overview(): the figures on the staff dashboard (/admin). Super admins see the whole company and every
// branch; a branch administrator sees only their own branch. Branch money and profit are not available
// yet, and the answer says which ticket brings each one, so the page never shows a made-up number:
// - money per branch needs bookings to record their branch (KAN-95, KAN-96);
// - gross profit needs the trip cost per traveler (KAN-97);
// - net profit also needs branch expenses (KAN-98); the full report is KAN-99.
const env = require('../../config/env');
const { agencyToday } = require('../../lib/agencyTime');
const accounts = require('../m01-accounts/service');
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

const COMING = [
  { key: 'branchMoney', label: 'Sales and refunds per branch', needs: 'Bookings record their branch', tickets: ['KAN-95', 'KAN-96'] },
  { key: 'grossProfit', label: 'Gross profit', needs: 'Trip cost per traveler on each departure', tickets: ['KAN-97'] },
  { key: 'netProfit', label: 'Net profit', needs: 'Branch expenses (rent, salaries)', tickets: ['KAN-98', 'KAN-99'] },
];

async function overview(user, { period }) {
  const today = agencyToday();
  const range = periodRange(period, today);
  const isSuper = accounts.branchScope(user) === null;

  const [teams, money, departuresNext30Days] = await Promise.all([
    accounts.branchTeams(user),
    // Company money only for head office: a branch administrator must not see other branches' sales,
    // and money cannot be split by branch until KAN-95.
    isSuper ? repo.moneyBetween(range.from, range.to, env.TIME_ZONE) : null,
    repo.departuresSoon(today, 30),
  ]);

  const open = teams.branches.filter((b) => b.active);
  const sum = (key) => open.reduce((n, b) => n + b[key], 0);

  return {
    scope: isSuper ? 'COMPANY' : 'BRANCH',
    period: { key: period, ...range, timeZone: env.TIME_ZONE },
    money: money && {
      sales: money.sales,
      refunds: money.refunds,
      revenue: (Number(money.sales) - Number(money.refunds)).toFixed(2),
      paidBookings: money.paidBookings,
      currency: 'USD',
    },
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
      sales: null, // KAN-95, KAN-96
      netProfit: null, // KAN-97, KAN-98, KAN-99
    })),
    coming: COMING,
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

const GROUP_LABEL = { day: 'Day', month: 'Month', destination: 'Destination' };

// FR-REP-01. Returns { title, period, columns, rows, totals, empty } (the same shape every report export uses).
async function sales(user, { groupBy = 'month', from, to, branchId }) {
  const lines = await repo.salesLines({ from, to, groupBy, branch: reportBranch(user, branchId), timeZone: env.TIME_ZONE });
  const rows = lines.map((l) => ({ key: l.key, bookings: l.bookings, sales: money(l.sales), refunds: money(l.refunds) }));
  const sum = (k) => rows.reduce((t, r) => t.plus(r[k]), new D(0)).toFixed(2);
  return {
    title: 'Sales report',
    period: { from, to, timeZone: env.TIME_ZONE },
    groupBy,
    columns: [
      { key: 'key', label: GROUP_LABEL[groupBy] },
      { key: 'bookings', label: 'Confirmed bookings', align: 'right' },
      { key: 'sales', label: 'Sales', align: 'right', money: true },
      { key: 'refunds', label: 'Refunds', align: 'right', money: true },
    ],
    rows,
    totals: { key: 'Total', bookings: rows.reduce((n, r) => n + r.bookings, 0), sales: sum('sales'), refunds: sum('refunds') },
    empty: rows.length ? null : 'No sales in this period.',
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

module.exports = { overview, periodRange , sales, cancellations, reportBranch };
