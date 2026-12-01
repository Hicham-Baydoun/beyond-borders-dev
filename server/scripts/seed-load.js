#!/usr/bin/env node
// NFR-PER-01 (KAN-70): load data for the search load test, in a SEPARATE database, never the shared one.
//   createdb bbtms_load
//   DATABASE_URL=postgresql://bbtms:bbtms@localhost:5432/bbtms_load npx prisma migrate deploy
//   node scripts/seed-load.js postgresql://bbtms:bbtms@localhost:5432/bbtms_load
// Creates 40 destinations, 200 packages, 1,500 departures over the next 12 months (plus some past ones),
// 2,000 customers and 20,000 bookings with their travelers, plus 100 booker accounts for perf/mixed_load.js. The target database name must contain "load".
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const env = require('../src/config/env');
const { protectPassport } = require('../src/lib/passport');

const target = process.argv[2];
function refuse(why) {
  console.error(`seed-load: ${why}`);
  process.exit(2);
}
if (!target) refuse('give the load database URL, for example postgresql://bbtms:bbtms@localhost:5432/bbtms_load');
const url = new URL(target);
if (/neon\.tech$/.test(url.hostname)) refuse('refusing the shared Neon database.');
if (!url.pathname.includes('load')) refuse('the database name must contain "load" (for example bbtms_load).');
const app = new URL(env.DATABASE_URL);
if (app.hostname === url.hostname && app.pathname === url.pathname) refuse("refusing the app's own database.");

const prisma = new PrismaClient({ datasources: { db: { url: target } } });

const COUNTRIES = ['Turkey', 'Jordan', 'Egypt', 'Greece', 'Cyprus', 'Italy', 'France', 'Spain', 'Georgia', 'Armenia'];
const SIZES = { destinations: 40, packages: 200, departures: 1500, customers: 2000, bookings: 20000 };
const DAY = 86_400_000;
const pick = (list, i) => list[i % list.length];
const day = (offset) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate()) + offset * DAY);
const randomRef = () => crypto.randomInt(36 ** 6).toString(36).padStart(6, '0').toUpperCase();

async function inChunks(rows, size, write) {
  for (let i = 0; i < rows.length; i += size) await write(rows.slice(i, i + size));
}

async function main() {
  const label = `load-${Date.now().toString(36)}`;
  console.log(`Seeding ${url.pathname.slice(1)} (${label})...`);

  await prisma.destination.createMany({
    data: Array.from({ length: SIZES.destinations }, (_, i) => ({ name: `Load City ${i + 1}`, country: pick(COUNTRIES, i), description: `Load test destination ${label}` })),
  });
  const destinations = await prisma.destination.findMany({ where: { description: `Load test destination ${label}` }, select: { id: true } });

  await prisma.package.createMany({
    data: Array.from({ length: SIZES.packages }, (_, i) => ({
      destinationId: pick(destinations, i).id,
      title: `Load Trip ${i + 1}`,
      description: `Load test package ${label}`,
      durationDays: 3 + (i % 8),
      pricePerPerson: 300 + (i % 40) * 25,
      includedServices: 'Flights, Hotel, Guide',
    })),
  });
  const packages = await prisma.package.findMany({ where: { description: `Load test package ${label}` }, select: { id: true, pricePerPerson: true, durationDays: true } });

  // 1,500 departures: 7-8 per package, spread from 60 days ago (some completed trips) to 360 days ahead.
  const departures = Array.from({ length: SIZES.departures }, (_, i) => {
    const pkg = pick(packages, i);
    const start = -60 + ((i * 7) % 420);
    return { packageId: pkg.id, departureDate: day(start), returnDate: day(start + pkg.durationDays), totalPlaces: 40 };
  });
  await inChunks(departures, 1000, (rows) => prisma.departure.createMany({ data: rows }));
  const deps = await prisma.departure.findMany({ where: { packageId: { in: packages.map((p) => p.id) } }, select: { id: true, packageId: true, departureDate: true } });
  const priceOf = new Map(packages.map((p) => [p.id, Number(p.pricePerPerson)]));

  const customers = Array.from({ length: SIZES.customers }, (_, i) => ({
    fullName: `Load Customer ${i + 1}`,
    email: `${label}-${i + 1}@load.test`,
    phone: `+961 70 ${String(100000 + i).slice(-6)}`,
    phoneDigits: `96170${String(100000 + i).slice(-6)}`,
    status: 'ACTIVE',
  }));
  await inChunks(customers, 1000, (rows) => prisma.customer.createMany({ data: rows }));
  const customerIds = (await prisma.customer.findMany({ where: { email: { startsWith: label } }, select: { id: true } })).map((c) => c.id);

  // 100 accounts the mixed load test logs in with (perf/mixed_load.js): booker-1..100@load.test, password Load#2027.
  const passwordHash = await bcrypt.hash('Load#2027', 10);
  await prisma.customer.createMany({
    data: Array.from({ length: 100 }, (_, i) => ({ fullName: `Load Booker ${i + 1}`, email: `booker-${i + 1}@load.test`, phone: '+961 71 000 000', phoneDigits: '96171000000', status: 'ACTIVE', passwordHash })),
    skipDuplicates: true,
  });

  // 20,000 bookings, about 13 per departure with 1-3 travelers each (never more than the 40 places).
  const passport = protectPassport('LT1234567');
  const now = new Date();
  let made = 0;
  while (made < SIZES.bookings) {
    const batch = [];
    for (let i = 0; i < 1000 && made + i < SIZES.bookings; i += 1) {
      const n = made + i;
      const dep = pick(deps, n);
      // Vary by round (the n-th booking of this departure), not by n: SIZES.departures is a multiple of 3 and 10,
      // so n % 3 would give every booking of a departure 3 travelers and overfill it. 14 rounds x 1-3 travelers <= 27.
      const round = Math.floor(n / deps.length);
      const travelers = 1 + (round % 3);
      const past = dep.departureDate < now;
      const status = past ? (round % 10 === 0 ? 'CANCELLED' : 'COMPLETED') : ['CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CONFIRMED', 'CANCELLED', 'EXPIRED', 'CONFIRMED'][round % 10];
      const price = priceOf.get(dep.packageId);
      batch.push({ reference: randomRef(), customerId: pick(customerIds, n), departureId: dep.id, channel: n % 4 === 0 ? 'AGENT' : 'ONLINE', status, pricePerPerson: price, totalPrice: price * travelers, holdUntil: new Date(now.getTime() - DAY), _travelers: travelers });
    }
    const travelerCounts = new Map(batch.map((b) => [b.reference, b._travelers]));
    const adultPrice = new Map(batch.map((b) => [b.reference, b.pricePerPerson]));
    await prisma.booking.createMany({ data: batch.map(({ _travelers, ...b }) => b), skipDuplicates: true });
    const saved = await prisma.booking.findMany({ where: { reference: { in: [...travelerCounts.keys()] } }, select: { id: true, reference: true } });
    const travelerRows = saved.flatMap((b) =>
      Array.from({ length: travelerCounts.get(b.reference) }, (_, t) => ({ bookingId: b.id, fullName: `Load Traveler ${t + 1}`, dateOfBirth: day(-12000), passportExpiry: day(2000), price: adultPrice.get(b.reference), ...passport })),
    );
    await prisma.traveler.createMany({ data: travelerRows });
    made += saved.length;
    process.stdout.write(`\r  bookings: ${made.toLocaleString('en-US')} / ${SIZES.bookings.toLocaleString('en-US')}`);
  }
  await prisma.$executeRawUnsafe('ANALYZE'); // fresh planner statistics before anyone measures
  console.log('\nDone.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
