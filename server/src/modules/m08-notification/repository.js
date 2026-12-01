// M8 Notification: database access. This module's table is email_message (the outbox, Table 27).
const prisma = require('../../lib/prisma');

// Null when an email with the same dedupe key already exists (the event was handled before).
async function create(data) {
  try {
    return await prisma.emailMessage.create({ data });
  } catch (err) {
    if (err?.code === 'P2002') return null;
    throw err;
  }
}

const findById = (id) => prisma.emailMessage.findUnique({ where: { id } });
const update = (id, data) => prisma.emailMessage.update({ where: { id }, data });

// WAITING emails whose next try is due, oldest first.
const findDue = (now, take = 50) =>
  prisma.emailMessage.findMany({ where: { status: 'WAITING', nextTryAt: { lte: now } }, orderBy: { nextTryAt: 'asc' }, take });

// Takes an email for one send attempt: pushes its next try to `leaseUntil`, but only if it is still WAITING and
// due. The minute job and an immediate try can't both send it. True when this caller got it.
async function claim(id, now, leaseUntil) {
  const { count } = await prisma.emailMessage.updateMany({ where: { id, status: 'WAITING', nextTryAt: { lte: now } }, data: { nextTryAt: leaseUntil } });
  return count === 1;
}

const list = ({ status, take = 100 }) =>
  prisma.emailMessage.findMany({
    where: status ? { status } : {},
    select: { id: true, recipient: true, subject: true, status: true, attempts: true, lastError: true, nextTryAt: true, retryUntil: true, sentAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take,
  });

const countFailed = () => prisma.emailMessage.count({ where: { status: 'FAILED' } });

// ENH-09 (KAN-114): review requests queued between `from` and `to`, without a reminder yet (one reminder, never more).
const reviewRequestsWithoutReminder = (from, to) => prisma.$queryRaw`
  SELECT r."dedupeKey" AS key FROM email_message r
  WHERE r."dedupeKey" LIKE 'review-request:%' AND r."createdAt" >= (${from}::timestamptz AT TIME ZONE 'UTC') AND r."createdAt" <= (${to}::timestamptz AT TIME ZONE 'UTC')
    AND NOT EXISTS (SELECT 1 FROM email_message m WHERE m."dedupeKey" = 'review-reminder:' || substr(r."dedupeKey", 16))`;

module.exports = { reviewRequestsWithoutReminder, countFailed, create, findById, update, findDue, claim, list };
