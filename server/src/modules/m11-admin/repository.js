// M11 Administration and Audit: database access through Prisma. Only this module's tables
// (audit_log_entry, cancellation_rule, maintenance_notice).
const prisma = require('../../lib/prisma');

// ---------- Maintenance notices (NFR-AVA-01) ----------

const noticeFields = {
  id: true,
  startsAt: true,
  endsAt: true,
  message: true,
  createdAt: true,
  cancelledAt: true,
  actualStart: true,
  actualEnd: true,
  createdBy: { select: { id: true, fullName: true } },
};

const createNotice = (data) => prisma.maintenanceNotice.create({ data, select: noticeFields });

const findNotice = (id) => prisma.maintenanceNotice.findUnique({ where: { id }, select: noticeFields });

const listNotices = () => prisma.maintenanceNotice.findMany({ select: noticeFields, orderBy: { startsAt: 'desc' }, take: 50 });

// Not cancelled, not over yet, and starting before `until`.
const listUpcomingNotices = (now, until) =>
  prisma.maintenanceNotice.findMany({
    where: { cancelledAt: null, endsAt: { gt: now }, startsAt: { lte: until } },
    select: { id: true, startsAt: true, endsAt: true, message: true },
    orderBy: { startsAt: 'asc' },
  });

const updateNotice = (id, data) => prisma.maintenanceNotice.update({ where: { id }, data, select: noticeFields });

// ---------- Cancellation policy (Table 20, FR-ADM-04) ----------

// The rule set in force at `at`: every row sharing the latest validFrom that is not after `at`.
async function findRulesAt(at) {
  const latest = await prisma.cancellationRule.findFirst({ where: { validFrom: { lte: at } }, orderBy: { validFrom: 'desc' }, select: { validFrom: true } });
  if (!latest) return [];
  return prisma.cancellationRule.findMany({ where: { validFrom: latest.validFrom }, orderBy: { minDaysBefore: 'desc' } });
}

// Every rule set ever saved, newest first (rows are never edited: a change inserts a new full set).
const listAllRules = () => prisma.cancellationRule.findMany({ orderBy: [{ validFrom: 'desc' }, { minDaysBefore: 'asc' }] });

const createRuleSet = (rules, validFrom) =>
  prisma.cancellationRule.createMany({ data: rules.map((r) => ({ ...r, validFrom })) });

// ---------- Branch expenses (BRN-05) ----------

const expenseInclude = { branch: { select: { id: true, name: true } }, createdBy: { select: { id: true, fullName: true } } };
const monthDate = (ym) => new Date(`${ym}-01T00:00:00Z`);

// branchId: undefined = every branch. from/to: 'YYYY-MM', both included.
const listExpenses = ({ branchId, from, to }) =>
  prisma.branchExpense.findMany({
    where: { ...(branchId !== undefined && { branchId }), ...((from || to) && { month: { ...(from && { gte: monthDate(from) }), ...(to && { lte: monthDate(to) }) } }) },
    include: expenseInclude,
    orderBy: [{ month: 'desc' }, { branchId: 'asc' }, { category: 'asc' }, { id: 'asc' }],
  });

const findExpense = (id) => prisma.branchExpense.findUnique({ where: { id }, include: expenseInclude });
const createExpense = (data) => prisma.branchExpense.create({ data, include: expenseInclude });
const updateExpense = (id, data) => prisma.branchExpense.update({ where: { id }, data, include: expenseInclude });
const deleteExpense = (id) => prisma.branchExpense.delete({ where: { id } });

// For M10: totals per branch and month.
const expenseTotals = ({ branchId, from, to }) =>
  prisma.branchExpense.groupBy({
    by: ['branchId', 'month'],
    where: { ...(branchId !== undefined && { branchId }), month: { gte: monthDate(from), lte: monthDate(to) } },
    _sum: { amount: true },
    orderBy: [{ branchId: 'asc' }, { month: 'asc' }],
  });

// ---------- Audit log (FR-ADM-01, FR-ADM-02) ----------
// Insert and read only. The database refuses UPDATE, DELETE and TRUNCATE on this table (migration
// 20261130150000), so there is deliberately no update or delete function here.

const createAuditEntry = (data) => prisma.auditLogEntry.create({ data });

// filter: { actor, action, entity, entityId, from, to } (from/to: Date, to exclusive). Newest first.
function auditWhere({ actor, action, entity, entityId, from, to }) {
  return {
    ...(actor && { actorName: { contains: actor, mode: 'insensitive' } }),
    ...(action && { action: { startsWith: action } }),
    ...(entity && { entity }),
    ...(entityId && { entityId: { equals: entityId, mode: 'insensitive' } }),
    ...((from || to) && { createdAt: { ...(from && { gte: from }), ...(to && { lt: to }) } }),
  };
}

async function listAudit(filter, { page, pageSize }) {
  const where = auditWhere(filter);
  const [total, rows] = await Promise.all([
    prisma.auditLogEntry.count({ where }),
    prisma.auditLogEntry.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }),
  ]);
  return { total, rows };
}

// ENH-09 (KAN-114): agency settings, one row per key in system_setting.
const getSettings = (keys) => prisma.systemSetting.findMany({ where: { key: { in: keys } } });
const putSetting = (key, value) => prisma.systemSetting.upsert({ where: { key }, update: { value }, create: { key, value } });

module.exports = { getSettings, putSetting, createNotice, findNotice, listNotices, listUpcomingNotices, updateNotice, findRulesAt, listAllRules, createRuleSet, createAuditEntry, listAudit, listExpenses, findExpense, createExpense, updateExpense, deleteExpense, expenseTotals, monthDate };
