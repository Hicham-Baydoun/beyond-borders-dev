// M2 Catalog: database access through Prisma. Only this module's tables
// (destination, photo, package, promotion, departure).
const prisma = require('../../lib/prisma');

const { conflict } = require('../../lib/errors');

const date = (s) => new Date(`${s}T00:00:00Z`); // 'YYYY-MM-DD' -> DATE column value

// ---------- Destinations and photos (FR-CAT-01) ----------

const photoFields = { id: true };
const listDestinations = (where = {}) =>
  prisma.destination.findMany({
    where,
    orderBy: [{ status: 'asc' }, { name: 'asc' }],
    include: { photos: { select: photoFields, orderBy: { id: 'asc' } }, _count: { select: { packages: true } } },
  });
const findDestination = (id) =>
  prisma.destination.findUnique({ where: { id }, include: { photos: { select: photoFields, orderBy: { id: 'asc' } } } });
const createDestination = (data) => prisma.destination.create({ data, include: { photos: { select: photoFields } } });
const updateDestination = (id, data) =>
  prisma.destination.update({ where: { id }, data, include: { photos: { select: photoFields, orderBy: { id: 'asc' } } } });

const addPhoto = (destinationId, filePath) => prisma.photo.create({ data: { destinationId, filePath }, select: { id: true } });
const findPhoto = (id) => prisma.photo.findUnique({ where: { id } });
const deletePhoto = (id) => prisma.photo.delete({ where: { id } });

// ---------- Packages (FR-CAT-02) ----------

const packageInclude = {
  photos: { select: photoFields, orderBy: { id: 'asc' } },
  destination: { select: { id: true, name: true, country: true, status: true, photos: { select: photoFields, orderBy: { id: 'asc' } } } },
};
const listPackages = (where = {}) =>
  prisma.package.findMany({
    where,
    orderBy: [{ status: 'asc' }, { title: 'asc' }],
    include: { ...packageInclude, _count: { select: { departures: true } } },
  });
const findPackage = (id) =>
  prisma.package.findUnique({
    where: { id },
    include: {
      ...packageInclude,
      departures: { orderBy: { departureDate: 'asc' } },
      promotions: { orderBy: [{ startDate: 'asc' }, { id: 'asc' }] },
    },
  });
const createPackage = (data) => prisma.package.create({ data, include: packageInclude });
const updatePackage = (id, data) => prisma.package.update({ where: { id }, data, include: packageInclude });

// ---------- Departures (FR-CAT-03) ----------

// db: prisma, or a transaction that must not reach for a second connection (M4 booking lock).
const findDeparture = (id, db = prisma) => db.departure.findUnique({ where: { id }, include: { package: { include: packageInclude } } });
const createDeparture = (packageId, d) => prisma.$transaction(async tx => {
  await tx.$queryRaw`SELECT id FROM package WHERE id = ${packageId} FOR UPDATE`;
  const existing = await tx.departure.findFirst({ where: { packageId, departureDate: date(d.departureDate) }, select: { id: true } });
  if (existing) throw conflict('A departure already exists on this date. Edit the existing departure or choose another date.');
  return tx.departure.create({
    data: { packageId, departureDate: date(d.departureDate), returnDate: date(d.returnDate), totalPlaces: d.totalPlaces, costPerPerson: d.costPerPerson ?? null },
  });
});
const updateDeparture = (id, d) =>
  prisma.departure.update({
    where: { id },
    data: {
      ...(d.departureDate && { departureDate: date(d.departureDate) }),
      ...(d.returnDate && { returnDate: date(d.returnDate) }),
      ...(d.totalPlaces !== undefined && { totalPlaces: d.totalPlaces }),
      ...(d.costPerPerson !== undefined && { costPerPerson: d.costPerPerson }),
    },
  });

const findDeparturesByIds = (ids) =>
  prisma.departure.findMany({ where: { id: { in: ids } }, include: { package: { include: packageInclude } } });

// Figure 13: an OPEN departure becomes DEPARTED on its departure date (no new bookings or cancellations).
const markDeparted = async (today) =>
  (await prisma.departure.updateMany({ where: { status: 'OPEN', departureDate: { lte: date(today) } }, data: { status: 'DEPARTED' } })).count;

// BRN-03: what each traveler costs, for profit reports (M10).
const findDepartureCosts = (ids) => prisma.departure.findMany({ where: { id: { in: ids } }, select: { id: true, costPerPerson: true } });

// FR-CAT-05: the departure stops taking bookings for good.
const cancelDeparture = (id, cancelReason) => prisma.departure.update({ where: { id }, data: { status: 'CANCELLED', cancelReason } });

// For pricing many departures at once: each departure with its package price and promotions.
const departuresForPricing = (ids) =>
  prisma.departure.findMany({
    where: { id: { in: ids } },
    select: { id: true, departureDate: true, package: { select: { pricePerPerson: true, childPercent: true, infantPercent: true, promotions: true } } },
  });

// ---------- Extras (ENH-04, KAN-109) ----------

const listExtras = (packageId, { activeOnly = false } = {}) =>
  prisma.packageExtra.findMany({ where: { packageId, ...(activeOnly && { active: true }) }, orderBy: [{ active: 'desc' }, { id: 'asc' }] });
const findExtra = (id) => prisma.packageExtra.findUnique({ where: { id } });
const createExtra = (packageId, data) => prisma.packageExtra.create({ data: { packageId, ...data } });
const updateExtra = (id, data) => prisma.packageExtra.update({ where: { id }, data });

// ---------- Promo codes (ENH-05, KAN-110) ----------

const promoData = (c) => ({ ...c, validFrom: date(c.validFrom), validTo: date(c.validTo) });
const listPromoCodes = () => prisma.promoCode.findMany({ orderBy: [{ active: 'desc' }, { validTo: 'desc' }, { code: 'asc' }] });
const findPromoCode = (id) => prisma.promoCode.findUnique({ where: { id } });
const findPromoCodeByCode = (code) => prisma.promoCode.findUnique({ where: { code } });
const createPromoCode = (c) => prisma.promoCode.create({ data: promoData(c) });
const updatePromoCode = (id, data) => prisma.promoCode.update({ where: { id }, data });
// FR-BKG-03 style: the booking transaction locks the code row, so two customers cannot both take its last use.
async function lockPromoCode(tx, id) {
  const [row] = await tx.$queryRaw`SELECT id FROM promo_code WHERE id = ${id} FOR UPDATE`;
  return row ?? null;
}

// ---------- Promotions (FR-CAT-04) ----------

const promotionData = (p) => ({ name: p.name, type: p.type, value: p.value, startDate: date(p.startDate), endDate: date(p.endDate) });
const findPromotion = (id) => prisma.promotion.findUnique({ where: { id } });
const createPromotion = (packageId, p) => prisma.promotion.create({ data: { packageId, ...promotionData(p) } });
const updatePromotion = (id, p) => prisma.promotion.update({ where: { id }, data: promotionData(p) });
const deletePromotion = (id) => prisma.promotion.delete({ where: { id } });

// Seasonal prices of a package that overlap [start, end], except `exceptId` (the one being edited).
const overlappingSeasonal = (packageId, start, end, exceptId) =>
  prisma.promotion.findFirst({
    where: {
      packageId,
      type: 'SEASONAL_PRICE',
      startDate: { lte: date(end) },
      endDate: { gte: date(start) },
      ...(exceptId && { id: { not: exceptId } }),
    },
  });

const publicPackages = { status: 'ACTIVE', destination: { status: 'ACTIVE' } };
const visiblePackage = id => prisma.package.findFirst({ where: { id, ...publicPackages }, select: { id: true } });
const publicListings = () => Promise.all([
  prisma.package.findMany({ where: publicPackages, select: { id: true }, orderBy: { id: 'asc' } }),
  prisma.destination.findMany({ where: { status: 'ACTIVE' }, select: { name: true }, orderBy: { name: 'asc' } }),
]);

const MAX_RESULTS = 200;
const likeTerm = (s) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`; // a typed % or _ is a letter, not a wildcard

// Bookable departures: OPEN, leaving after `today`, package and destination ACTIVE, matching the filters.
// Places left and prices are added by the service (M4 and M2 own those rules).
// term matches the destination name or country, or the package title.
function candidates({ today, term, from, to }) {
  const like = term ? likeTerm(term) : null;
  return prisma.$queryRaw`
    SELECT d.id AS "departureId", d."departureDate", d."returnDate",
           p.id AS "packageId", p.title, p."durationDays",
           dest.name AS destination, dest.country,
           (SELECT MIN(ph.id) FROM photo ph WHERE (p."ownPhotos" AND ph."packageId" = p.id) OR (NOT p."ownPhotos" AND ph."destinationId" = dest.id)) AS "photoId"
    FROM departure d
    JOIN package p ON p.id = d."packageId"
    JOIN destination dest ON dest.id = p."destinationId"
    WHERE d.status = 'OPEN' AND d."departureDate" > ${today}::date
      AND p.status = 'ACTIVE' AND dest.status = 'ACTIVE'
      AND (${like}::text IS NULL OR dest.name ILIKE ${like} OR dest.country ILIKE ${like} OR p.title ILIKE ${like})
      AND (${from}::date IS NULL OR d."departureDate" >= ${from}::date)
      AND (${to}::date IS NULL OR d."departureDate" <= ${to}::date)
    ORDER BY d."departureDate", p.title
    LIMIT ${MAX_RESULTS}`;
}

module.exports = {
  visiblePackage,
  publicListings,
  candidates,
  listDestinations,
  findDestination,
  createDestination,
  updateDestination,
  addPhoto,
  findPhoto,
  deletePhoto,
  listPackages,
  findPackage,
  createPackage,
  updatePackage,
  findDeparture,
  findDeparturesByIds,
  markDeparted,
  cancelDeparture,
  findDepartureCosts,
  createDeparture,
  updateDeparture,
  departuresForPricing,
  listExtras,
  listPromoCodes,
  findPromoCode,
  findPromoCodeByCode,
  createPromoCode,
  updatePromoCode,
  lockPromoCode,
  findExtra,
  createExtra,
  updateExtra,
  findPromotion,
  createPromotion,
  updatePromotion,
  deletePromotion,
  overlappingSeasonal,
};
