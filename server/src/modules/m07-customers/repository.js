// M7 Customers: database access. M7's one table is saved_traveler (ENH-07, KAN-112). The customer table belongs to
// M1 and is reached through accounts' service (see service.js).
const prisma = require('../../lib/prisma');

// A customer's saved travelers, by name.
const listSaved = (customerId) =>
  prisma.savedTraveler.findMany({ where: { customerId }, orderBy: [{ fullName: 'asc' }, { id: 'asc' }] });
// Only that customer's: another customer's id finds nothing.
const findSaved = (customerId, id) => prisma.savedTraveler.findFirst({ where: { id, customerId } });
const findSavedByIds = (customerId, ids) => prisma.savedTraveler.findMany({ where: { customerId, id: { in: ids } } });
// Count of rows changed: 0 when the saved traveler is not that customer's (or was deleted meanwhile).
const updateSaved = (customerId, id, data) => prisma.savedTraveler.updateMany({ where: { id, customerId }, data });
const deleteSaved = (customerId, id) => prisma.savedTraveler.deleteMany({ where: { id, customerId } });
// ENH-19 (account deletion): inside M1's transaction.
const deleteAllSaved = (customerId, db = prisma) => db.savedTraveler.deleteMany({ where: { customerId } });

// Adds rows while the customer has fewer than `max` saved travelers. One customer's adds wait for each other (a
// transaction lock on the customer's id), so two at once can't pass the limit. Returns the rows created.
function createUnderLimit(customerId, rows, max) {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`saved_traveler:${customerId}`}, 0))`;
    const room = Math.max(0, max - (await tx.savedTraveler.count({ where: { customerId } })));
    const created = [];
    for (const data of rows.slice(0, room)) created.push(await tx.savedTraveler.create({ data }));
    return created;
  });
}

// Passports expiring between two dates whose reminder has not gone out, oldest saved first.
const passportsToRemind = (from, until, take = 500) =>
  prisma.savedTraveler.findMany({
    where: { expiryReminderSentAt: null, passportExpiry: { gte: from, lte: until } },
    orderBy: { id: 'asc' },
    take,
  });
// Only the version the job read (seenUpdatedAt): a passport changed meanwhile stays unmarked for the next run.
const markReminded = (id, seenUpdatedAt, at) =>
  prisma.savedTraveler.updateMany({ where: { id, updatedAt: seenUpdatedAt, expiryReminderSentAt: null }, data: { expiryReminderSentAt: at } });

module.exports = {
  listSaved,
  findSaved,
  findSavedByIds,
  updateSaved,
  deleteSaved,
  deleteAllSaved,
  createUnderLimit,
  passportsToRemind,
  markReminded,
};
