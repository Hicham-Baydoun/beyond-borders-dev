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

module.exports = { countFailed, create, findById, update, findDue, claim, list };
