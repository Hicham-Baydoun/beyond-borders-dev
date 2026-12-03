// M2 Catalog: business rules. Other modules call these functions, never the repository.
// FR-CAT-01 destinations and photos, FR-CAT-02 packages, FR-CAT-03 departures, FR-CAT-04 prices (BR-01).
const { agencyToday } = require('../../lib/agencyTime');
const storage = require('../../adapters/storage');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict, notFound } = require('../../lib/errors');
const { computePrice, day } = require('./pricing');
const { sniffFileType } = require('../../lib/fileType');
const repo = require('./repository');

// M4 owns bookings; it also needs priceFor() from here, so it is loaded on first use (no require cycle).
const bookings = () => require('../m04-booking/service');

const MSG = {
  destinationNotFound: 'We could not find this destination. Refresh the list and try again.',
  packageNotFound: 'We could not find this package. Refresh the list and try again.',
  departureNotFound: 'We could not find this departure. Refresh the page and try again.',
  promotionNotFound: 'We could not find this price or promotion. Refresh the page and try again.',
  extraNotFound: 'We could not find this extra. Refresh the page and try again.',
  photoNotFound: 'We could not find this photo. Refresh the page and try again.',
  inactiveDestination: 'Choose an active destination. Restore the destination first if it is archived.',
  archivedPackage: 'This package is archived. Restore it before adding departures or prices.',
  future: 'The departure date must be in the future.',
  overlap: 'This seasonal price overlaps another one for the same package. Change the dates so they do not overlap.',
  photoType: 'Upload JPG or PNG photos only.',
  noPhoto: 'Choose at least one photo to upload.',
};

const fieldError = (field, message) => badRequest('Some fields are not valid. Please correct them and try again.', { [field]: [message] });
const changed = (actor, entity, entityId, action, extra = {}) => emit(Events.CATALOG_CHANGED, { actor, entity, entityId, action, ...extra });

// ---------- Output shapes ----------

const photoDto = (p) => ({ id: p.id, url: `/api/v1/photos/${p.id}` });
const destinationDto = (d) => ({
  id: d.id,
  name: d.name,
  country: d.country,
  description: d.description,
  status: d.status,
  photos: (d.photos ?? []).map(photoDto),
  ...(d._count && { packageCount: d._count.packages }),
});
const packageDto = (p) => ({
  id: p.id,
  title: p.title,
  description: p.description,
  durationDays: p.durationDays,
  pricePerPerson: p.pricePerPerson.toFixed(2),
  childPercent: p.childPercent ?? null, // ENH-02
  infantPercent: p.infantPercent ?? null,
  singleSupplement: money(p.singleSupplement), // ENH-03: null = single rooms not offered
  currency: p.currency,
  includedServices: p.includedServices,
  status: p.status,
  destination: { id: p.destination.id, name: p.destination.name, country: p.destination.country, status: p.destination.status },
  photos: ((p.ownPhotos ? p.photos : p.destination.photos) ?? []).map(photoDto),
  ...(p._count && { departureCount: p._count.departures }),
});
const departureDto = (d, placesLeft) => ({
  id: d.id,
  departureDate: day(d.departureDate),
  returnDate: day(d.returnDate),
  totalPlaces: d.totalPlaces,
  status: d.status,
  ...(placesLeft !== undefined && { placesLeft }),
});
// Nullable Decimal -> '480.00' | null. Staff views add the cost; the public departureDto never has it (BRN-03).
const money = (v) => v?.toFixed(2) ?? null;
const adminDepartureDto = (d, placesLeft) => ({ ...departureDto(d, placesLeft), costPerPerson: money(d.costPerPerson) });

// ENH-04: an extra as shown to customers and staff.
const extraDto = (e) => ({ id: e.id, name: e.name, price: e.price.toFixed(2), per: e.per, refundable: e.refundable, active: e.active });

const promotionDto = (p) => ({
  id: p.id,
  name: p.name,
  type: p.type,
  value: p.value.toFixed(2),
  startDate: day(p.startDate),
  endDate: day(p.endDate),
});

// ---------- Destinations (FR-CAT-01) ----------

async function listDestinations({ includeArchived = false } = {}) {
  return (await repo.listDestinations(includeArchived ? {} : { status: 'ACTIVE' })).map(destinationDto);
}

async function findDestinationOrFail(id) {
  const d = await repo.findDestination(id);
  if (!d) throw notFound(MSG.destinationNotFound);
  return d;
}

async function createDestination(data, actor) {
  const d = await repo.createDestination(data);
  changed(actor, 'destination', d.id, 'created');
  return destinationDto(d);
}

async function updateDestination(id, data, actor) {
  await findDestinationOrFail(id);
  const d = await repo.updateDestination(id, data);
  changed(actor, 'destination', id, 'updated', { fields: Object.keys(data) });
  return destinationDto(d);
}

// Never deleted: packages and bookings still refer to it. Archived destinations leave search (M3).
async function setDestinationStatus(id, status, actor) {
  await findDestinationOrFail(id);
  const d = await repo.updateDestination(id, { status });
  changed(actor, 'destination', id, status === 'ARCHIVED' ? 'archived' : 'restored');
  return destinationDto(d);
}

// JPG and PNG only, recognized from the file's first bytes, not its name.
const imageExtension = (buffer) => sniffFileType(buffer, ['jpg', 'png'])?.ext ?? null;

// files: from multer (memory storage, 5 MB each at most). All files are checked before any is saved.
async function addPhotos(destinationId, files, actor) {
  await findDestinationOrFail(destinationId);
  // Multer always gives an array; anything else (a tampered request) is treated as "no photo".
  if (!Array.isArray(files) || files.length === 0) throw badRequest(MSG.noPhoto);
  const typed = files.map((f) => ({ f, ext: imageExtension(f.buffer) }));
  const wrong = typed.find((t) => !t.ext);
  if (wrong) throw badRequest(`${wrong.f.originalname}: ${MSG.photoType}`);
  for (const { f, ext } of typed) {
    const rel = await storage.save('photos', f.buffer, ext);
    await repo.addPhoto(destinationId, rel);
  }
  changed(actor, 'destination', destinationId, 'photos_added', { count: files.length });
  return destinationDto(await repo.findDestination(destinationId));
}

async function deletePhoto(destinationId, photoId, actor) {
  const photo = await repo.findPhoto(photoId);
  if (!photo || photo.destinationId !== destinationId) throw notFound(MSG.photoNotFound);
  await repo.deletePhoto(photoId);
  await storage.remove(photo.filePath).catch(() => {}); // the row is gone; a leftover file is harmless
  changed(actor, 'destination', destinationId, 'photo_deleted', { photoId });
  return destinationDto(await repo.findDestination(destinationId));
}

// For GET /photos/:id. Returns the absolute file path, or throws 404.
async function photoFile(id) {
  const photo = await repo.findPhoto(id);
  if (!photo) throw notFound(MSG.photoNotFound);
  return storage.resolve(photo.filePath);
}

// ---------- Packages (FR-CAT-02) ----------

async function listPackages({ status } = {}) {
  return (await repo.listPackages(status ? { status } : {})).map(packageDto);
}

async function findPackageOrFail(id) {
  const p = await repo.findPackage(id);
  if (!p) throw notFound(MSG.packageNotFound);
  return p;
}

async function assertActiveDestination(destinationId) {
  const d = await repo.findDestination(destinationId);
  if (!d || d.status !== 'ACTIVE') throw fieldError('destinationId', MSG.inactiveDestination);
}

// The admin's full view: departures with places left, and every price rule.
async function getPackageForAdmin(id) {
  const p = await findPackageOrFail(id);
  const left = await bookings().placesLeft(p.departures.map((d) => d.id));
  return {
    ...packageDto(p),
    departures: p.departures.map((d) => adminDepartureDto(d, left.get(d.id))),
    promotions: p.promotions.map(promotionDto),
    extras: (await repo.listExtras(id)).map(extraDto), // ENH-04: active and inactive
  };
}

async function createPackage(data, actor) {
  await assertActiveDestination(data.destinationId);
  const p = await repo.createPackage(data);
  changed(actor, 'package', p.id, 'created', { pricePerPerson: data.pricePerPerson });
  return packageDto(p);
}

// A price change never touches existing bookings: they keep the price frozen at creation (BR-01).
async function updatePackage(id, data, actor) {
  const before = await findPackageOrFail(id);
  if (data.destinationId !== undefined && data.destinationId !== before.destinationId) await assertActiveDestination(data.destinationId);
  const p = await repo.updatePackage(id, data);
  const priceChange = data.pricePerPerson !== undefined && !before.pricePerPerson.equals(data.pricePerPerson);
  const rateChange = ['childPercent', 'infantPercent'].filter((k) => data[k] !== undefined && data[k] !== before[k]);
  const supplementChange = data.singleSupplement !== undefined && money(before.singleSupplement) !== money(p.singleSupplement);
  changed(actor, 'package', id, 'updated', {
    fields: Object.keys(data),
    ...(priceChange && { price: { from: before.pricePerPerson.toFixed(2), to: p.pricePerPerson.toFixed(2) } }),
    ...(rateChange.length && { rates: Object.fromEntries(rateChange.map((k) => [k, { from: before[k], to: p[k] }])) }),
    ...(supplementChange && { singleSupplement: { from: money(before.singleSupplement), to: money(p.singleSupplement) } }),
  });
  return packageDto(p);
}

async function setPackageStatus(id, status, actor) {
  await findPackageOrFail(id);
  const p = await repo.updatePackage(id, { status });
  changed(actor, 'package', id, status === 'ARCHIVED' ? 'archived' : 'restored');
  return packageDto(p);
}

// ---------- Departures (FR-CAT-03) ----------

async function createDeparture(packageId, data, actor) {
  const p = await findPackageOrFail(packageId);
  if (p.status !== 'ACTIVE') throw conflict(MSG.archivedPackage);
  if (data.departureDate <= agencyToday()) throw fieldError('departureDate', MSG.future);
  const d = await repo.createDeparture(packageId, data);
  // departureDate: for ENH-08's "new date" alerts to customers who saved the package (M7).
  changed(actor, 'departure', d.id, 'created', { packageId, departureDate: day(d.departureDate), costPerPerson: money(d.costPerPerson) });
  return adminDepartureDto(d, d.totalPlaces);
}

async function updateDeparture(id, data, actor) {
  const before = await repo.findDeparture(id);
  if (!before) throw notFound(MSG.departureNotFound);
  const departureDate = data.departureDate ?? day(before.departureDate);
  const returnDate = data.returnDate ?? day(before.returnDate);
  if (returnDate <= departureDate) throw fieldError('returnDate', 'The return date must be after the departure date.');
  if (data.departureDate && data.departureDate <= agencyToday()) throw fieldError('departureDate', MSG.future);
  // Places can't go below what is already held or confirmed (same count as FR-SRC-04).
  const left = (await bookings().placesLeft([id])).get(id);
  const taken = before.totalPlaces - left;
  if (data.totalPlaces !== undefined && data.totalPlaces < taken) {
    throw conflict(`${taken} places are already held or booked on this departure, so it needs at least ${taken} places.`, { taken });
  }
  const d = await repo.updateDeparture(id, data);
  changed(actor, 'departure', id, 'updated', { fields: Object.keys(data), ...(data.costPerPerson !== undefined && { costPerPerson: data.costPerPerson }) });
  return adminDepartureDto(d, d.totalPlaces - taken);
}

// ---------- FR-CAT-05: cancel a departure ----------
// Every Pending or Confirmed booking on it is cancelled by the agency with a 100% refund of what was paid, the
// same way it was paid (card through the gateway, cash or transfer as a Pending refund for an agent). Customers
// are emailed (M8). Running it again finishes any booking a failure left behind.

Object.assign(MSG, {
  departureLeft: 'This departure has already left, so it can no longer be cancelled.',
});

async function departureCancelPreview(id) {
  const d = await repo.findDeparture(id);
  if (!d) throw notFound(MSG.departureNotFound);
  return { departure: departureDto(d), bookings: await bookings().bookingsOnDeparture(id) };
}

async function cancelDeparture(id, reason, actor) {
  const d = await repo.findDeparture(id);
  if (!d) throw notFound(MSG.departureNotFound);
  if (d.status === 'DEPARTED' || (d.status === 'OPEN' && day(d.departureDate) <= agencyToday())) throw conflict(MSG.departureLeft);
  const cancelled = d.status === 'CANCELLED' ? d : await repo.cancelDeparture(id, reason);
  const results = await bookings().cancelForDeparture(id, cancelled.cancelReason ?? reason, actor);
  emit(Events.DEPARTURE_CANCELLED, { actor, entity: 'departure', entityId: id, reason: cancelled.cancelReason ?? reason, bookings: results.map((r) => r.reference) });
  return { departure: departureDto(cancelled), bookings: results };
}

// ---------- Prices and promotions (FR-CAT-04, BR-01) ----------

async function assertNoOverlap(packageId, p, exceptId) {
  if (p.type !== 'SEASONAL_PRICE') return;
  if (await repo.overlappingSeasonal(packageId, p.startDate, p.endDate, exceptId)) throw fieldError('startDate', MSG.overlap);
}

async function createPromotion(packageId, data, actor) {
  const p = await findPackageOrFail(packageId);
  if (p.status !== 'ACTIVE') throw conflict(MSG.archivedPackage);
  await assertNoOverlap(packageId, data);
  const promo = await repo.createPromotion(packageId, data);
  changed(actor, 'promotion', promo.id, 'created', { packageId, type: data.type, value: data.value });
  return promotionDto(promo);
}

async function updatePromotion(id, data, actor) {
  const before = await repo.findPromotion(id);
  if (!before) throw notFound(MSG.promotionNotFound);
  await assertNoOverlap(before.packageId, data, id);
  const promo = await repo.updatePromotion(id, data);
  changed(actor, 'promotion', id, 'updated', { packageId: before.packageId });
  return promotionDto(promo);
}

async function deletePromotion(id, actor) {
  const before = await repo.findPromotion(id);
  if (!before) throw notFound(MSG.promotionNotFound);
  await repo.deletePromotion(id);
  changed(actor, 'promotion', id, 'deleted', { packageId: before.packageId });
}

// Prices of many departures for one booking date, in one query: Map(departureId -> computePrice result).
// bookingDate defaults to today at the agency.
// opts.ignoreDiscounts (ENH-05): the price before any automatic discount (seasonal prices still apply).
async function pricesFor(departureIds, bookingDate = agencyToday(), opts = {}) {
  if (!departureIds.length) return new Map();
  const rows = await repo.departuresForPricing(departureIds);
  return new Map(
    rows.map((d) => [
      d.id,
      computePrice({
        basePrice: d.package.pricePerPerson,
        departureDate: d.departureDate,
        bookingDate,
        promotions: d.package.promotions,
        childPercent: d.package.childPercent,
        infantPercent: d.package.infantPercent,
        ignoreDiscounts: Boolean(opts.ignoreDiscounts),
      }),
    ]),
  );
}

// BR-01 for one departure. Used by M4 when a booking is created (the price is then frozen on the booking).
async function priceFor(departureId, bookingDate = agencyToday(), opts = {}) {
  const price = (await pricesFor([departureId], bookingDate, opts)).get(departureId);
  if (!price) throw notFound(MSG.departureNotFound);
  return price;
}

// ---------- Extras (ENH-04, KAN-109) ----------
// Taking an extra off the package makes it inactive: new bookings can't choose it, bookings already made keep their
// frozen copy (M4 booking_extra), so their totals never change.

async function createExtra(packageId, data, actor) {
  const p = await findPackageOrFail(packageId);
  if (p.status !== 'ACTIVE') throw conflict(MSG.archivedPackage);
  const e = await repo.createExtra(packageId, data);
  changed(actor, 'extra', e.id, 'created', { packageId, name: e.name, price: e.price.toFixed(2), per: e.per });
  return extraDto(e);
}

async function updateExtra(id, data, actor) {
  const before = await repo.findExtra(id);
  if (!before) throw notFound(MSG.extraNotFound);
  const e = await repo.updateExtra(id, data);
  const action = data.active === false ? 'deactivated' : data.active === true && !before.active ? 'reactivated' : 'updated';
  changed(actor, 'extra', id, action, { packageId: before.packageId, fields: Object.keys(data) });
  return extraDto(e);
}

// The extras a customer may choose now, for the package page, the booking form and M4's booking check.
const activeExtras = async (packageId) => (await repo.listExtras(packageId, { activeOnly: true })).map(extraDto);

// ---------- Promo codes (ENH-05, KAN-110) ----------

const PROMO_MSG = {
  unknown: "We don't know this code. Check the spelling, or leave the field empty.",
  inactive: 'This code is no longer valid. Remove it or use another code.',
  notYet: (d) => `This code works from ${d}. Remove it for now, or book from that day.`,
  expired: 'This code has expired. Remove it or use another code.',
  otherTrip: 'This code is not valid for this trip. Remove it or use another code.',
  taken: 'A code with this name already exists. Choose another name.',
};
const promoDto = (c) => ({
  id: c.id,
  code: c.code,
  kind: c.kind,
  value: c.value.toFixed(2),
  validFrom: day(c.validFrom),
  validTo: day(c.validTo),
  maxUses: c.maxUses,
  maxPerCustomer: c.maxPerCustomer,
  packageIds: c.packageIds,
  active: c.active,
  createdAt: c.createdAt,
});

// Admin list, with uses and revenue from M4.
async function listPromoCodes() {
  const rows = await repo.listPromoCodes();
  const stats = await bookings().promoStats(rows.map((c) => c.id));
  return rows.map((c) => ({ ...promoDto(c), ...(stats.get(c.id) ?? { uses: 0, paidBookings: 0, revenue: '0.00', saved: '0.00' }) }));
}

async function createPromoCode(data, actor) {
  if (await repo.findPromoCodeByCode(data.code)) throw fieldError('code', PROMO_MSG.taken);
  const c = await repo.createPromoCode(data);
  changed(actor, 'promo_code', c.id, 'created', { code: c.code, kind: c.kind, value: c.value.toFixed(2) });
  return promoDto(c);
}

async function setPromoCodeActive(id, active, actor) {
  if (!(await repo.findPromoCode(id))) throw notFound('We could not find this code. Refresh the list and try again.');
  const c = await repo.updatePromoCode(id, { active });
  changed(actor, 'promo_code', id, active ? 'reactivated' : 'deactivated', { code: c.code });
  return promoDto(c);
}

// The code a customer typed, checked for this trip and day (uses are counted by M4 under a lock). Throws a
// message under "promoCode" when it can't be used.
async function promoCodeFor(text, { packageId, today = agencyToday() }) {
  const promoErr = (m) => badRequest(m, { promoCode: [m] });
  const c = await repo.findPromoCodeByCode(String(text).trim().toUpperCase());
  if (!c) throw promoErr(PROMO_MSG.unknown);
  if (!c.active) throw promoErr(PROMO_MSG.inactive);
  if (today < day(c.validFrom)) throw promoErr(PROMO_MSG.notYet(day(c.validFrom)));
  if (today > day(c.validTo)) throw promoErr(PROMO_MSG.expired);
  if (c.packageIds.length && !c.packageIds.includes(packageId)) throw promoErr(PROMO_MSG.otherTrip);
  return { id: c.id, code: c.code, kind: c.kind, value: c.value.toFixed(2), maxUses: c.maxUses, maxPerCustomer: c.maxPerCustomer };
}

// For M4, inside its booking transaction.
const lockPromoCode = (tx, id) => repo.lockPromoCode(tx, id);

// ---------- For other modules (M3 package page, M4 booking) ----------

// A package as visitors may see it: null when it or its destination is archived (unless includeArchived, for staff).
async function getPublicPackage(id, { includeArchived = false } = {}) {
  const p = await repo.findPackage(id);
  if (!p || (!includeArchived && (p.status !== 'ACTIVE' || p.destination.status !== 'ACTIVE'))) return null;
  return { ...packageDto(p), departures: p.departures.map((d) => departureDto(d)) };
}

// A departure with its package and destination, for booking checks (M4). Null when it does not exist.
// db: the caller's transaction when called inside one (M4 re-checks the departure under its row lock).
async function getDeparture(id, db) {
  const d = await repo.findDeparture(id, db);
  if (!d) return null;
  return { ...departureDto(d), package: packageDto(d.package) };
}

// BRN-03, for M10 profit reports: Map(departureId -> cost per traveler as a 2-decimal string, or null if missing).
async function getDepartureCosts(ids) {
  if (!ids.length) return new Map();
  return new Map((await repo.findDepartureCosts(ids)).map((d) => [d.id, money(d.costPerPerson)]));
}

// Map(id -> departure with package), for booking lists (one query for the whole page).
async function getDepartures(ids) {
  if (!ids.length) return new Map();
  return new Map((await repo.findDeparturesByIds(ids)).map((d) => [d.id, { ...departureDto(d), package: packageDto(d.package) }]));
}

// Run daily by M12 with the bookings' completion job (FR-BKG-09). Returns how many departures changed.
const markDeparted = (today = agencyToday()) => repo.markDeparted(today);

module.exports = {
  visiblePackage: repo.visiblePackage,
  publicListings: repo.publicListings,
  searchCandidates: repo.candidates,
  getDepartureCosts,
  departureCancelPreview,
  cancelDeparture,
  getDepartures,
  markDeparted,
  listDestinations,
  createDestination,
  updateDestination,
  setDestinationStatus,
  addPhotos,
  deletePhoto,
  photoFile,
  listPackages,
  getPackageForAdmin,
  createPackage,
  updatePackage,
  setPackageStatus,
  createDeparture,
  updateDeparture,
  createPromotion,
  updatePromotion,
  deletePromotion,
  priceFor,
  pricesFor,
  createExtra,
  updateExtra,
  activeExtras,
  listPromoCodes,
  createPromoCode,
  setPromoCodeActive,
  promoCodeFor,
  lockPromoCode,
  getPublicPackage,
  getDeparture,
  MSG,
};
