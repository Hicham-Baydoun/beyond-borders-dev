const path = require('node:path');
const prisma = require('../../lib/prisma');
const storage = require('../../adapters/storage');
const { agencyToday } = require('../../lib/agencyTime');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const { Events, emit } = require('../../lib/eventBus');
const { seriesDates } = require('./seriesDates');

async function departureSeries(id, input, actor, save) {
  if (input.first <= agencyToday()) throw badRequest('Choose a future first departure.');
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM package WHERE id = ${id} FOR UPDATE`;
    const pkg = await tx.package.findUnique({ where: { id } });
    if (!pkg) throw notFound();
    if (pkg.status !== 'ACTIVE') throw conflict('Restore this package before adding departures.');
    let dates;
    try { dates = seriesDates(input, pkg.durationDays); }
    catch (error) { if (error instanceof RangeError) throw badRequest(error.message); throw error; }
    const found = await tx.departure.findMany({
      where: { packageId: id, departureDate: { in: dates.map(d => new Date(d.departureDate)) } },
      select: { departureDate: true },
    });
    const existing = new Set(found.map(d => d.departureDate.toISOString().slice(0, 10)));
    const create = dates.filter(d => !existing.has(d.departureDate));
    if (save && create.length) await tx.departure.createMany({ data: create.map(d => ({
      packageId: id, totalPlaces: input.totalPlaces, departureDate: new Date(d.departureDate), returnDate: new Date(d.returnDate),
    })) });
    return { dates, skipped: [...existing].sort(), created: save ? create.length : 0 };
  });
  if (save && result.created) {
    // departureDates: the new ones only (ENH-08's "new dates" alerts, M7).
    const skipped = new Set(result.skipped);
    const departureDates = result.dates.map(d => d.departureDate).filter(d => !skipped.has(d));
    emit(Events.CATALOG_CHANGED, { actor, entity: 'package', entityId: id, action: 'departure_series_created', count: result.created, departureDates });
  }
  return result;
}

async function duplicatePackage(id, actor) {
  const copied = [];
  let duplicate;
  try {
    duplicate = await prisma.$transaction(async tx => {
      const source = await tx.package.findUnique({ where: { id }, include: {
        promotions: true, photos: { orderBy: { id: 'asc' } }, destination: { include: { photos: { orderBy: { id: 'asc' } } } },
      } });
      if (!source) throw notFound();
      // The child and infant rates and the single supplement (KAN-107, KAN-108) are prices too: a copy without them
      // would charge children the adult price and offer no single rooms.
      const { destinationId, description, includedServices, pricePerPerson, currency, durationDays, childPercent, infantPercent, singleSupplement } = source;
      const clone = await tx.package.create({ data: {
        title: source.title.slice(0, 153) + ' (copy)', destinationId, description, includedServices, pricePerPerson, currency, durationDays,
        childPercent, infantPercent, singleSupplement,
        status: 'ARCHIVED', ownPhotos: true,
        promotions: { create: source.promotions.map(({ name, type, value, startDate, endDate }) => ({ name, type, value, startDate, endDate })) },
      } });
      for (const photo of source.ownPhotos ? source.photos : source.destination.photos) {
        const bytes = await storage.read(photo.filePath);
        const filePath = await storage.save('photos', bytes, path.extname(photo.filePath));
        copied.push(filePath);
        await tx.photo.create({ data: { packageId: clone.id, filePath } });
      }
      return clone;
    }, { timeout: 30000 });
  } catch (error) {
    await Promise.allSettled(copied.map(file => storage.remove(file)));
    throw error;
  }
  emit(Events.CATALOG_CHANGED, { actor, entity: 'package', entityId: duplicate.id, action: 'duplicated', sourceId: id });
  return duplicate;
}

module.exports = { departureSeries, duplicatePackage };
