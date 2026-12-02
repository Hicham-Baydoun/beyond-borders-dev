// M7 Customers: business rules. Other modules call these functions, never the repository.
// FR-CUS-01 agents create and edit customer records, FR-CUS-02 search by name, email or phone.
// The customer table belongs to M1 (Accounts), so every read and write goes through accounts' service;
// M7 adds what the front desk needs on top (booking counts, the agent as the actor).
const accounts = require('../m01-accounts/service');
const bookings = require('../m04-booking/service');

const prisma = require('../../lib/prisma');

async function withBookingCounts(customers) {
  const ids = customers.map(c => c.id);
  const [counts, links] = await Promise.all([
    bookings.countByCustomer(ids),
    prisma.customerTagLink.findMany({ where: { customerId: { in: ids } }, include: { tag: true }, orderBy: { tag: { name: 'asc' } } }),
  ]);
  const tags = new Map(ids.map(id => [id, []]));
  for (const link of links) tags.get(link.customerId).push(link.tag);
  return customers.map(c => ({ ...c, bookings: counts.get(c.id) ?? 0, tags: tags.get(c.id) }));
}

async function search(term, tagId) {
  const links = tagId && await prisma.customerTagLink.findMany({ where: { tagId }, select: { customerId: true } });
  return withBookingCounts(await accounts.searchCustomers(term, links?.map(link => link.customerId)));
}

const create = (data, staff) => accounts.createCustomerByStaff(data, staff);

async function get(id) {
  const [customer] = await withBookingCounts([await accounts.getCustomer(id)]);
  return customer;
}

const update = (id, changes, staff) => accounts.updateCustomer(id, changes, staff);

// ENH-08 (KAN-113), loaded on first use: M1 (account deletion) and M12 (the daily price check) call these.
const savedTrips = () => require('./savedTrips');
const removeSavedTrips = (customerId, db) => savedTrips().removeForCustomer(customerId, db);
const checkSavedTripPrices = () => savedTrips().checkSavedTripPrices();

module.exports = { search, create, get, update, removeSavedTrips, checkSavedTripPrices };
