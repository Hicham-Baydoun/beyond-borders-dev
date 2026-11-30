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

module.exports = { createNotice, findNotice, listNotices, listUpcomingNotices, updateNotice, findRulesAt, listAllRules, createRuleSet, createAuditEntry, listAudit };
