// ENH-08 (KAN-113): saved trips. Logged-in customers save packages with the heart button (search results, package
// page) and find them on /saved-trips with the next departure and today's price, from M3 so the numbers match the
// package page. The table saved_package belongs to M7.
//
// Alerts, opt-in for each saved trip: an email through M8 when the package gets a new departure or its lowest price
// per person drops (a new discount or seasonal price). The listener is on catalog.changed; the daily M12 job
// "saved-trip-prices" also catches drops with no catalog change on that day (a discount whose first day comes later).
// - At most one email per customer, trip and week: M8's dedupe key holds the trip and the week's Monday.
// - lastPrice is the price a drop is measured from. A drop that this week's limit held back is kept, so the job tells
//   it next week if the price is still lower; a rise is recorded silently.
// - New dates held back (this week's limit, or an email that could not be queued) wait in pendingDates, so the next
//   check (the daily job at the latest) tells them. One customer's failed email never stops the others'.
// - Checks of one package run one after the other, and lastPrice is only written over the value the check read, so an
//   older check can't put back an older price.
// - Turning alerts off, the email's "Stop alerts" link and unsaving also stop the alert emails not sent yet.
// - Each email has a signed "Stop alerts" link that turns that trip's alerts off without logging in.
const crypto = require('crypto');
const { Prisma } = require('@prisma/client');
const { savedTripAlertsSchema, savedTripStopAlertsSchema } = require('@bb/shared');
const env = require('../../config/env');
const prisma = require('../../lib/prisma');
const clock = require('../../lib/clock');
const { agencyToday, addDays } = require('../../lib/agencyTime');
const { Events, on } = require('../../lib/eventBus');
const { badRequest, notFound } = require('../../lib/errors');
const { handle } = require('../../lib/http');
const validate = require('../../middleware/validate');
const { Roles, requireRole, publicRoute } = require('../../middleware/auth');

// Loaded on first use: these modules load others that load this one.
const accounts = () => require('../m01-accounts/service');
const catalog = () => require('../m02-catalog/service');
const search = () => require('../m03-search/service');
const notifications = () => require('../m08-notification/service');

const D = Prisma.Decimal;
const MSG = {
  notOffered: 'This trip is not available any more. Search for another one.',
  notSaved: 'This trip is not in your saved trips. Refresh the page and try again.',
  badLink: 'This link is not valid. Open it again from the email, or turn alerts off on your Saved trips page.',
};

// ---------- The "Stop alerts" link ----------

// An HMAC of the saved trip's id: it works without logging in, for that one saved trip only. Unsaving the trip (or
// saving it again, which makes a new row) ends it.
const stopToken = (id) => crypto.createHmac('sha256', Buffer.from(env.ENCRYPTION_KEY, 'hex')).update(`saved-trip-alerts:${id}`).digest('base64url');
const stopUrl = (id) => `${env.CLIENT_URL}/saved-trips/alerts-off?id=${id}&t=${stopToken(id)}`;
const sameToken = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

// The Monday of the agency's week ('YYYY-MM-DD'): alerts are limited per trip and week.
function weekOf(today = agencyToday()) {
  const weekday = (new Date(`${today}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday 0 ... Sunday 6
  return addDays(today, -weekday);
}

// ---------- The customer's list ----------

// summary: M3's packageSummaries() entry (title, destination, photo, next departure, "from" price).
const tripDto = (row, summary) => ({ ...summary, packageId: row.packageId, alerts: row.alerts, savedAt: row.createdAt });

// trips: saved packages still on the site, newest first. gone: saved packages taken off the site (archived), shown
// as a short note with a button that removes them.
async function list(customerId) {
  const rows = await prisma.savedPackage.findMany({ where: { customerId }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] });
  const summaries = await search().packageSummaries(rows.map((r) => r.packageId));
  const trips = [];
  const gone = [];
  for (const row of rows) {
    const s = summaries.get(row.packageId);
    if (s?.available) trips.push(tripDto(row, s));
    else gone.push({ packageId: row.packageId, title: s?.title ?? null });
  }
  return { trips, gone };
}

// The hearts and the menu count: saved packages still on the site.
async function savedIds(customerId) {
  const rows = await prisma.savedPackage.findMany({ where: { customerId }, select: { packageId: true } });
  const visible = await Promise.all(rows.map((r) => catalog().visiblePackage(r.packageId)));
  return visible.filter(Boolean).map((p) => p.id);
}

// Saving twice is fine (the heart may be clicked in two tabs). Alerts start off: the customer turns them on.
async function save(customerId, packageId) {
  const s = (await search().packageSummaries([packageId])).get(packageId);
  if (!s?.available) throw notFound(MSG.notOffered);
  const where = { customerId_packageId: { customerId, packageId } };
  let row;
  try {
    row = await prisma.savedPackage.upsert({ where, update: {}, create: { customerId, packageId, lastPrice: s.fromPrice.pricePerPerson, createdAt: clock.now() } });
  } catch (err) {
    if (err?.code !== 'P2002') throw err;
    row = await prisma.savedPackage.findUnique({ where }); // the same save from another tab won the race
  }
  return tripDto(row, s);
}

async function unsave(customerId, packageId) {
  await prisma.savedPackage.deleteMany({ where: { customerId, packageId } });
  await notifications().stopSavedTripAlerts(customerId, packageId);
}

// Turning alerts on starts from today's price: a drop is one that happens from now on.
async function setAlerts(customerId, packageId, alerts) {
  const s = (await search().packageSummaries([packageId])).get(packageId);
  const data = { alerts, ...(alerts && s?.available && { lastPrice: s.fromPrice.pricePerPerson }) };
  const { count } = await prisma.savedPackage.updateMany({ where: { customerId, packageId }, data });
  if (!count) throw notFound(MSG.notSaved);
  if (!alerts) await notifications().stopSavedTripAlerts(customerId, packageId);
  const row = await prisma.savedPackage.findUnique({ where: { customerId_packageId: { customerId, packageId } } });
  if (!row) throw notFound(MSG.notSaved);
  return s?.available ? tripDto(row, s) : { packageId, alerts: row.alerts };
}

// The email's "Stop alerts" link. A link whose trip was unsaved since then has nothing left to stop.
async function stopAlerts({ id, token }) {
  if (!sameToken(token, stopToken(id))) throw badRequest(MSG.badLink);
  const row = await prisma.savedPackage.findUnique({ where: { id } });
  if (!row) return { title: null, message: 'This trip is no longer in your saved trips, so it sends no alerts.' };
  await prisma.savedPackage.update({ where: { id }, data: { alerts: false } });
  await notifications().stopSavedTripAlerts(row.customerId, row.packageId);
  const title = (await search().packageSummaries([row.packageId])).get(row.packageId)?.title ?? null;
  return { title, message: `Alerts are off${title ? ` for ${title}` : ''}. The trip stays in your saved trips.` };
}

// ---------- Alerts ----------

// Checks of one package wait for each other (the catalog listener and the daily job can overlap).
const running = new Map();
function oneAtATime(packageId, fn) {
  const run = (running.get(packageId) ?? Promise.resolve()).catch(() => {}).then(fn);
  running.set(packageId, run);
  const done = () => running.get(packageId) === run && running.delete(packageId);
  run.then(done, done);
  return run;
}

// Every saved row of one package: an email for customers with alerts on when the price dropped below their lastPrice
// or new dates were added (newDates: 'YYYY-MM-DD'[], plus the row's pendingDates), and lastPrice kept up to date.
// A trip taken off the site sends nothing. Returns { sent, failed }.
const checkPackage = (packageId, options) => oneAtATime(packageId, () => checkPackageNow(packageId, options));

async function checkPackageNow(packageId, { newDates = [] } = {}) {
  const rows = await prisma.savedPackage.findMany({ where: { packageId }, orderBy: { id: 'asc' } });
  if (!rows.length) return { sent: 0, failed: 0 };
  const trip = (await search().packageSummaries([packageId])).get(packageId);
  if (!trip?.available) return { sent: 0, failed: 0 };
  const today = agencyToday();
  const price = new D(trip.fromPrice.pricePerPerson);
  const customers = await accounts().customersByIds([...new Set(rows.filter((r) => r.alerts).map((r) => r.customerId))]);
  const week = weekOf();
  let sent = 0;
  let failed = 0;
  for (const row of rows) {
    const dropped = price.lt(row.lastPrice);
    const customer = row.alerts ? customers.get(row.customerId) : null;
    // This check's new dates and the ones held back before, still to come, each once and in order.
    const dates = [...new Set([...row.pendingDates, ...newDates])].filter((d) => d > today).sort();
    let keepLastPrice = false;
    let pending = [];
    if (customer?.status === 'ACTIVE' && !customer.deletedAt && (dropped || dates.length)) {
      try {
        const email = await notifications().savedTripAlert({
          customer,
          trip,
          oldPrice: dropped ? row.lastPrice.toFixed(2) : null,
          newPrice: dropped ? price.toFixed(2) : null,
          newDates: dates,
          stopUrl: stopUrl(row.id),
          week,
        });
        if (email) sent += 1;
        else {
          keepLastPrice = dropped; // this week's alert is already out: the drop and the dates wait for next week
          pending = dates;
        }
      } catch (err) {
        // Not queued (a database error): this customer's alert waits for the next check, the others still go.
        console.error(`Saved trip ${row.id}: the alert could not be queued:`, err.message);
        failed += 1;
        keepLastPrice = dropped;
        pending = dates;
      }
    }
    const data = {
      ...(!keepLastPrice && !price.eq(row.lastPrice) && { lastPrice: price }),
      ...((pending.length || row.pendingDates.length) && { pendingDates: pending }),
    };
    // Only over what this check read: a newer baseline (alerts turned on again meanwhile) is never replaced.
    if (Object.keys(data).length) await prisma.savedPackage.updateMany({ where: { id: row.id, lastPrice: row.lastPrice }, data });
  }
  return { sent, failed };
}

// catalog.changed (M2): which package may have new dates or a new price.
async function onCatalogChanged(e) {
  if (e.entity === 'departure' && e.action === 'created') return checkPackage(e.packageId, { newDates: e.departureDate ? [e.departureDate] : [] });
  if (e.entity === 'package' && e.action === 'departure_series_created') return checkPackage(e.entityId, { newDates: e.departureDates ?? [] });
  if (e.entity === 'package' && e.action === 'updated') return checkPackage(e.entityId);
  if (e.entity === 'promotion' && e.packageId) return checkPackage(e.packageId);
  if (e.entity === 'departure' && e.action === 'updated') {
    const d = await catalog().getDeparture(e.entityId); // a new date can bring a seasonal price
    if (d) return checkPackage(d.package.id);
  }
  return null;
}

// M12 "saved-trip-prices" (daily): every package someone wants alerts for, checked again.
async function checkSavedTripPrices() {
  const packages = await prisma.savedPackage.findMany({ where: { alerts: true }, distinct: ['packageId'], select: { packageId: true }, orderBy: { packageId: 'asc' } });
  let sent = 0;
  for (const { packageId } of packages) {
    try {
      sent += (await checkPackage(packageId)).sent;
    } catch (err) {
      console.error(`Saved trips of package ${packageId}: the check failed:`, err.message); // the next packages still go
    }
  }
  return { packages: packages.length, sent };
}

// ENH-19 (KAN-124), from M1's account deletion, inside its transaction: saved trips are personal data.
const removeForCustomer = (customerId, db = prisma) => db.savedPackage.deleteMany({ where: { customerId } });

function listen() {
  on(Events.CATALOG_CHANGED, onCatalogChanged);
}

// ---------- Routes (customers only, except the email link) ----------

function routes(router) {
  const customer = requireRole(Roles.CUSTOMER);
  router.get('/saved-trips', customer, handle(async (req, res) => res.json(await list(req.user.id))));
  router.get('/saved-trips/ids', customer, handle(async (req, res) => res.json({ packageIds: await savedIds(req.user.id) })));
  router.put('/saved-trips/:id', customer, validate.id, handle(async (req, res) => res.json({ trip: await save(req.user.id, req.params.id) })));
  router.delete('/saved-trips/:id', customer, validate.id, handle(async (req, res) => {
    await unsave(req.user.id, req.params.id);
    res.sendStatus(204);
  }));
  router.patch('/saved-trips/:id', customer, validate.id, validate({ body: savedTripAlertsSchema }), handle(async (req, res) => {
    res.json({ trip: await setAlerts(req.user.id, req.params.id, req.body.alerts) });
  }));
  // From the alert email: no login, the signed link is the proof.
  router.post('/saved-trips/alerts-off', publicRoute, validate({ body: savedTripStopAlertsSchema }), handle(async (req, res) => res.json(await stopAlerts(req.body))));
}

module.exports = { routes, listen, checkPackage, checkSavedTripPrices, removeForCustomer, stopToken, weekOf, MSG };
