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
// The price fields priceView() put on a departure, copied as they are (priceView itself needs the raw price).
const priceFieldsOf = (d) => ({ pricePerPerson: d.pricePerPerson, oldPrice: d.oldPrice, discountPercent: d.discountPercent, childPrice: d.childPrice, infantPrice: d.infantPrice });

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

// A package's upcoming open departures (soonest first) with places left and today's price, and its "From $X":
// the lowest price among them, or the package price when there are none.
async function upcomingWithPrices(pkg, today) {
  const upcoming = pkg.departures.filter((d) => d.status === 'OPEN' && d.departureDate > today);
  const ids = upcoming.map((d) => d.id);
  const [left, prices] = await Promise.all([bookings.placesLeft(ids), catalog.pricesFor(ids, today)]);
  const departures = upcoming.map((d) => ({ ...d, placesLeft: left.get(d.id) ?? 0, ...priceView(prices.get(d.id)) }));
  const cheapest = departures.reduce((min, d) => (!min || Number(d.pricePerPerson) < Number(min.pricePerPerson) ? d : min), null);
  const fromPrice = cheapest
    ? priceFieldsOf(cheapest)
    : priceView(computePrice({ basePrice: pkg.pricePerPerson, departureDate: today, bookingDate: today, childPercent: pkg.childPercent, infantPercent: pkg.infantPercent }));
  return { departures, fromPrice };
}

// FR-SRC-03. Archived packages are 404 for visitors; staff can still open them (seeStaffView).
async function packageDetails(id, { seeStaffView = false } = {}) {
  const pkg = await catalog.getPublicPackage(id, { includeArchived: seeStaffView });
  if (!pkg) throw notFound('This trip is not available any more. Search for another one.');
  const today = agencyToday();
  const [{ departures, fromPrice }, reviewSummary, extras] = await Promise.all([
    upcomingWithPrices(pkg, today),
    reviews().summaryFor(pkg.id),
    catalog.activeExtras(pkg.id), // ENH-04
  ]);

  return {
    ...pkg,
    departures,
    extras,
    fromPrice,
    // FR-SRC-03: average and count of visible reviews only (M9).
    ...reviewSummary,
  };
}

// ENH-08 (KAN-113), for M7's saved trips and their alerts: Map(packageId -> summary) with the same prices as the
// package page. available: false when the package or its destination is archived (the trip left the site).
// Packages that no longer exist are left out.
async function packageSummaries(packageIds) {
  const today = agencyToday();
  const pkgs = await Promise.all(packageIds.map((id) => catalog.getPublicPackage(id, { includeArchived: true })));
  const rows = await Promise.all(
    pkgs.filter(Boolean).map(async (pkg) => {
      const { departures, fromPrice } = await upcomingWithPrices(pkg, today);
      const next = departures[0] ?? null;
      return {
        id: pkg.id,
        title: pkg.title,
        durationDays: pkg.durationDays,
        destination: { name: pkg.destination.name, country: pkg.destination.country },
        photoUrl: pkg.photos[0]?.url ?? null,
        available: pkg.status === 'ACTIVE' && pkg.destination.status === 'ACTIVE',
        nextDeparture: next && { id: next.id, departureDate: next.departureDate, returnDate: next.returnDate, placesLeft: next.placesLeft, ...priceFieldsOf(next) },
        fromPrice,
      };
    }),
  );
  return new Map(rows.map((r) => [r.id, r]));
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

module.exports = { search, packageDetails, departureDetails, packageSummaries, SORTS };
