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
const updateIfWaiting = async (id, data) => {
  await prisma.emailMessage.updateMany({ where: { id, status: 'WAITING' }, data });
  return findById(id);
};
const requeueWhatsAppIfResendable = (id, data, optOutError) =>
  prisma.emailMessage.updateMany({
    where: { id, channel: 'WHATSAPP', status: 'FAILED', OR: [{ lastError: null }, { lastError: { not: optOutError } }] },
    data,
  });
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

// Emails still WAITING whose dedupe key starts with `prefix` (one customer's alerts for one trip) stop.
const stopWaiting = (prefix, data) => prisma.emailMessage.updateMany({ where: { status: 'WAITING', dedupeKey: { startsWith: prefix } }, data });

const list = ({ status, channel, take = 100 }) =>
  prisma.emailMessage.findMany({
    where: { ...(status && { status }), ...(channel && { channel }) }, // channel: ENH-12
    select: { id: true, channel: true, recipient: true, subject: true, status: true, attempts: true, lastError: true, nextTryAt: true, retryUntil: true, sentAt: true, createdAt: true },
    orderBy: { createdAt: 'desc' },
    take,
  });

const countFailed = () => prisma.emailMessage.count({ where: { status: 'FAILED' } });

// ENH-12: stops a customer's WhatsApp messages not sent yet (waiting, or failed and so resendable). The status is part
// of each update's condition, so a message sent while this runs keeps SENT. `wiped`: the body of one-time-link rows.
async function stopUnsentWhatsApp(customerId, data, wiped) {
  const unsent = { channel: 'WHATSAPP', customerId, status: { in: ['WAITING', 'FAILED'] } };
  const [links, others] = await prisma.$transaction([
    prisma.emailMessage.updateMany({ where: { ...unsent, linkExpiresAt: { not: null } }, data: { ...data, ...wiped } }),
    prisma.emailMessage.updateMany({ where: { ...unsent, linkExpiresAt: null }, data }),
  ]);
  return links.count + others.count;
}

// ENH-09 (KAN-114): review requests SENT between `from` and `to` (by sentAt: a request that never reached the
// customer gets no reminder), without a reminder yet (one reminder, never more).
const reviewRequestsWithoutReminder = (from, to) => prisma.$queryRaw`
  SELECT r."dedupeKey" AS key FROM email_message r
  WHERE r."dedupeKey" LIKE 'review-request:%' AND r.status = 'SENT'
    AND r."sentAt" >= (${from}::timestamptz AT TIME ZONE 'UTC') AND r."sentAt" <= (${to}::timestamptz AT TIME ZONE 'UTC')
    AND NOT EXISTS (SELECT 1 FROM email_message m WHERE m."dedupeKey" = 'review-reminder:' || substr(r."dedupeKey", 16))`;

// One send of the day's MAIL_DAILY_LIMIT; null when the day is used up. The day's row is created with ON CONFLICT:
// Prisma's upsert reads then inserts, so two emails starting the day together both inserted and one failed (P2002).
async function reserve(day, limit) {
  await prisma.$executeRaw`INSERT INTO mail_budget (day, reserved) VALUES (${day}, 0) ON CONFLICT (day) DO NOTHING`;
  const rows = await prisma.$queryRaw`UPDATE mail_budget SET reserved = reserved + 1 WHERE day = ${day}
    AND reserved < ${limit} RETURNING reserved`;
  return rows[0]?.reserved ?? null;
}
const release = day => prisma.mailBudget.updateMany({ where: { day, reserved: { gt: 0 } }, data: { reserved: { decrement: 1 } } });
module.exports = { stopWaiting, reviewRequestsWithoutReminder, reserve, release, countFailed, stopUnsentWhatsApp, create, findById, update, updateIfWaiting, requeueWhatsAppIfResendable, findDue, claim, list };
