// M3 Search: business rules. FR-SRC-01 search, FR-SRC-03 package details. FR-SRC-02 (sorting) builds on search().
// Prices come from M2 (BR-01) and places left from M4 (FR-SRC-04), so every page shows the same numbers.
const { Prisma } = require('@prisma/client');
const { agencyToday } = require('../../lib/agencyTime');
const { notFound } = require('../../lib/errors');
const catalog = require('../m02-catalog/service');
const bookings = require('../m04-booking/service');
const { computePrice, day } = require('../m02-catalog/pricing');
const repo = require('./repository');
// M9 loads M4, which loads this module's neighbours; loaded on first use.
const reviews = () => require('../m09-reviews/service');

const photoUrl = (id) => (id ? `/api/v1/photos/${id}` : null);
const priceView = (p) => ({
  pricePerPerson: p.pricePerPerson,
  // The price before the discount, shown crossed out; null when no discount applies.
  oldPrice: p.discountPercent > 0 ? p.priceBeforeDiscount : null,
  discountPercent: p.discountPercent,
  // ENH-02: "Children 2-11: $487.50, infants: $65"; null when the package has no such rate.
  childPrice: p.childPrice ?? null,
  infantPrice: p.infantPrice ?? null,
});

// filters: { destination, from, to, maxPrice, travelers } (validated by the route; travelers defaults to 1).
// Only departures with at least `travelers` places left, priced at or under maxPrice (the effective BR-01 price).
async function search({ destination, from, to, maxPrice, travelers = 1, sort = 'date' }) {
  const today = agencyToday();
  const rows = await repo.candidates({ today, term: destination?.trim() || null, from: from ?? null, to: to ?? null });
  const ids = rows.map((r) => r.departureId);
  const packageIds = [...new Set(rows.map((r) => r.packageId))];
  const [left, prices, popular] = await Promise.all([
    bookings.placesLeft(ids),
    catalog.pricesFor(ids, today),
    bookings.popularityByPackage(packageIds, POPULAR_DAYS),
  ]);
  const max = maxPrice ? new Prisma.Decimal(maxPrice) : null;

  return rows
    .map((r) => ({ r, placesLeft: left.get(r.departureId) ?? 0, price: prices.get(r.departureId) }))
    .filter(({ placesLeft, price }) => placesLeft >= travelers && (!max || max.gte(price.pricePerPerson)))
    .map(({ r, placesLeft, price }) => ({
      departureId: r.departureId,
      packageId: r.packageId,
      title: r.title,
      destination: r.destination,
      country: r.country,
      departureDate: day(r.departureDate),
      returnDate: day(r.returnDate),
      durationDays: r.durationDays,
      placesLeft,
      photoUrl: photoUrl(r.photoId),
      popularity: popular.get(r.packageId) ?? 0,
      ...priceView(price),
    }))
    .sort(comparators[sort] ?? byDate);
}

// FR-SRC-02. price: the effective BR-01 price; popularity: confirmed bookings of the package in the last 90 days.
// Ties are broken by departure date, then title, so the order is stable.
const SORTS = ['date', 'price_asc', 'price_desc', 'popularity'];
const POPULAR_DAYS = 90;
const byDate = (a, b) => a.departureDate.localeCompare(b.departureDate) || a.title.localeCompare(b.title);
const comparators = {
  date: byDate,
  price_asc: (a, b) => Number(a.pricePerPerson) - Number(b.pricePerPerson) || byDate(a, b),
  price_desc: (a, b) => Number(b.pricePerPerson) - Number(a.pricePerPerson) || byDate(a, b),
  popularity: (a, b) => b.popularity - a.popularity || byDate(a, b),
};

// FR-SRC-03. Archived packages are 404 for visitors; staff can still open them (seeStaffView).
async function packageDetails(id, { seeStaffView = false } = {}) {
  const pkg = await catalog.getPublicPackage(id, { includeArchived: seeStaffView });
  if (!pkg) throw notFound('This trip is not available any more. Search for another one.');
  const today = agencyToday();
  const upcoming = pkg.departures.filter((d) => d.status === 'OPEN' && d.departureDate > today);
  const ids = upcoming.map((d) => d.id);
  const [left, prices, reviewSummary, extras] = await Promise.all([
    bookings.placesLeft(ids),
    catalog.pricesFor(ids, today),
    reviews().summaryFor(pkg.id),
    catalog.activeExtras(pkg.id), // ENH-04
  ]);
  const departures = upcoming.map((d) => ({ ...d, placesLeft: left.get(d.id) ?? 0, ...priceView(prices.get(d.id)) }));
  const cheapest = departures.reduce((min, d) => (!min || Number(d.pricePerPerson) < Number(min.pricePerPerson) ? d : min), null);

  return {
    ...pkg,
    departures,
    extras,
    // "From $X": the lowest price among the upcoming departures, or the package price when there are none.
    fromPrice: cheapest
      ? priceView(cheapest)
      : priceView(computePrice({ basePrice: pkg.pricePerPerson, departureDate: today, bookingDate: today, childPercent: pkg.childPercent, infantPercent: pkg.infantPercent })),
    // FR-SRC-03: average and count of visible reviews only (M9).
    ...reviewSummary,
  };
}

// One bookable departure, for the booking page: dates, today's price and places left.
// 404 when it can't be booked any more (past, closed, or its package or destination archived).
// customerId (ENH-01): the signed-in customer, whose own waiting-list offer is free for them to book.
async function departureDetails(id, { customerId = null } = {}) {
  const d = await catalog.getDeparture(id);
  const today = agencyToday();
  const bookable = d && d.status === 'OPEN' && d.departureDate > today && d.package.status === 'ACTIVE' && d.package.destination.status === 'ACTIVE';
  if (!bookable) throw notFound('This departure can no longer be booked. Choose another date.');
  const [left, prices, extras] = await Promise.all([
    bookings.placesLeft([id], undefined, { exceptCustomerId: customerId }),
    catalog.pricesFor([id], today),
    catalog.activeExtras(d.package.id),
  ]);
  const { id: packageId, title, durationDays, destination, photos } = d.package;
  return {
    id: d.id,
    departureDate: d.departureDate,
    returnDate: d.returnDate,
    placesLeft: left.get(id) ?? 0,
    ...priceView(prices.get(id)),
    singleSupplement: d.package.singleSupplement, // ENH-03: null = single rooms not offered
    extras, // ENH-04: the extras that can be added on the booking form
    package: { id: packageId, title, durationDays, destination: { name: destination.name, country: destination.country }, photoUrl: photos[0]?.url ?? null },
  };
}

module.exports = { search, packageDetails, departureDetails, SORTS };
