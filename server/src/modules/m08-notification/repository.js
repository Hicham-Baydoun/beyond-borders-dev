// M8 Notification: database access. This module's table is email_message (the outbox, Table 27).
const prisma = require('../../lib/prisma');

// Null when an email with the same dedupe key already exists (the event was handled before).
// limitLinks: false for an email that expires but holds no one-time link (a waiting-list offer, ENH-01): it is
// neither held back by the link limit nor counted in it.
const NOT_A_LINK = [{ dedupeKey: null }, { NOT: { dedupeKey: { startsWith: 'waitlist-offer:' } } }];
async function create(data, { limitLinks = true } = {}) {
  if (data.linkExpiresAt && limitLinks) {
    const since = new Date(data.createdAt.getTime() - 3600000);
    return prisma.$transaction(async tx => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${data.recipient.toLowerCase()}, 123))`;
      const count = await tx.emailMessage.count({ where: { recipient: { equals: data.recipient, mode: 'insensitive' }, linkExpiresAt: { not: null }, createdAt: { gt: since }, OR: NOT_A_LINK } });
      if (count >= 3) return null;
      return tx.emailMessage.create({ data });
    });
  }
  try {
    return await prisma.emailMessage.create({ data });
  } catch (err) {
    if (err?.code === 'P2002') return null;
    throw err;
  }
}

const findById = (id) => prisma.emailMessage.findUnique({ where: { id } });
const update = (id, data) => prisma.emailMessage.update({ where: { id }, data });

// WAITING emails whose next try is due: one-time links first, soonest to expire first (they stop working), then the
// others oldest first. Under the daily limit, a password link is never left waiting behind ordinary emails.
const findDue = (now, take = 50) =>
  prisma.emailMessage.findMany({ where: { status: 'WAITING', nextTryAt: { lte: now } }, orderBy: [{ linkExpiresAt: { sort: 'asc', nulls: 'last' } }, { nextTryAt: 'asc' }], take });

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

// ENH-09 (KAN-114): review requests SENT between `from` and `to` (by sentAt: a request that never reached the
// customer gets no reminder), without a reminder yet (one reminder, never more).
const reviewRequestsWithoutReminder = (from, to) => prisma.$queryRaw`
  SELECT r."dedupeKey" AS key FROM email_message r
  WHERE r."dedupeKey" LIKE 'review-request:%' AND r.status = 'SENT'
    AND r."sentAt" >= (${from}::timestamptz AT TIME ZONE 'UTC') AND r."sentAt" <= (${to}::timestamptz AT TIME ZONE 'UTC')
    AND NOT EXISTS (SELECT 1 FROM email_message m WHERE m."dedupeKey" = 'review-reminder:' || substr(r."dedupeKey", 16))`;

async function reserve(day, limit) {
  await prisma.mailBudget.upsert({ where: { day }, create: { day }, update: {} });
  const rows = await prisma.$queryRaw`UPDATE mail_budget SET reserved = reserved + 1 WHERE day = ${day}
    AND reserved < ${limit} RETURNING reserved`;
  return rows[0]?.reserved ?? null;
}
const release = day => prisma.mailBudget.updateMany({ where: { day, reserved: { gt: 0 } }, data: { reserved: { decrement: 1 } } });
module.exports = { reviewRequestsWithoutReminder, reserve, release, countFailed, create, findById, update, findDue, claim, list };
