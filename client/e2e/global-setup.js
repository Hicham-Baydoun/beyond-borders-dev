// Creates the accounts the smoke suite logs in with, in the TEST database only (see playwright.config.js).
// Idempotent: safe to run before every test run.
import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { createRequire } from 'node:module';
import { E2E_ADMIN, E2E_AGENT, E2E_BRANCH, E2E_BRANCH_ADMIN, E2E_CUSTOMER, E2E_FULL, E2E_TRIP, arabicCustomer, waitlistCustomer } from './accounts.js';

// The database client and bcrypt are server workspace dependencies, not client dependencies.
const require = createRequire(new URL('../../server/package.json', import.meta.url));
const DAY = 86_400_000;

// The server's passport format (server/src/lib/crypto.js): iv.tag.data in base64, AES-256-GCM.
function encrypt(plain) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(process.env.ENCRYPTION_KEY || '0'.repeat(64), 'hex'), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((b) => b.toString('base64')).join('.');
}

export default async function globalSetup(config) {
  const url = process.env.E2E_DATABASE_URL || 'postgresql://bbtms:bbtms@localhost:5432/bbtms_test';
  if (/neon\.tech/.test(url)) throw new Error('The smoke suite must not run against the shared Neon database.');

  const { PrismaClient } = require('@prisma/client');
  const bcrypt = require('bcryptjs');
  const prisma = new PrismaClient({ datasources: { db: { url } } });
  try {
    const branch = await prisma.branch.upsert({ where: { name: E2E_BRANCH.name }, update: { active: true }, create: E2E_BRANCH });
    for (const account of [E2E_ADMIN, E2E_BRANCH_ADMIN, E2E_AGENT]) {
      const passwordHash = await bcrypt.hash(account.password, 4);
      const branchId = account.role === 'SUPER_ADMIN' ? null : branch.id;
      const iv = randomBytes(12);
      const key = Buffer.from(process.env.ENCRYPTION_KEY || '0'.repeat(64), 'hex');
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(randomBytes(20).toString('hex')), cipher.final()]);
      const mfaSecret = account.role === 'AGENT' ? null : [iv, cipher.getAuthTag(), encrypted].map(v => v.toString('base64')).join('.');
      await prisma.staffUser.upsert({
        where: { email: account.email },
        update: { passwordHash, mfaSecret, mfaRecovery: [], role: account.role, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null, sessionsRevokedAt: null, branchId },
        create: { fullName: account.name, email: account.email, role: account.role, passwordHash, mfaSecret, branchId },
      });
    }
    // The customer and a bookable trip. Old smoke bookings are removed so the trip never fills up.
    const customerHash = await bcrypt.hash(E2E_CUSTOMER.password, 4);
    const customer = await prisma.customer.upsert({
      where: { email: E2E_CUSTOMER.email },
      // A customer of the smoke branch, so its agent sees them.
      update: { passwordHash: customerHash, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null, sessionsRevokedAt: null, branchId: branch.id },
      create: { fullName: E2E_CUSTOMER.name, email: E2E_CUSTOMER.email, phone: '+961 70 000 000', phoneDigits: '96170000000', passwordHash: customerHash, status: 'ACTIVE', branchId: branch.id },
    });
    await prisma.payment.deleteMany({ where: { booking: { customerId: customer.id } } });
    await prisma.booking.deleteMany({ where: { customerId: customer.id } });
    const destination =
      (await prisma.destination.findFirst({ where: { name: E2E_TRIP.destination } })) ??
      (await prisma.destination.create({ data: { name: E2E_TRIP.destination, country: E2E_TRIP.country, description: 'Smoke test destination' } }));
    await prisma.destination.update({ where: { id: destination.id }, data: { status: 'ACTIVE' } });
    const pkg =
      (await prisma.package.findFirst({ where: { title: E2E_TRIP.title } })) ??
      (await prisma.package.create({
        data: { destinationId: destination.id, title: E2E_TRIP.title, description: 'Smoke test package', durationDays: 5, pricePerPerson: E2E_TRIP.price, includedServices: 'Flights, hotel' },
      }));
    await prisma.package.update({ where: { id: pkg.id }, data: { status: 'ACTIVE' } });
    const inDays = (n) => new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + n));
    const bookable =
      (await prisma.departure.findFirst({
        where: { packageId: pkg.id, status: 'OPEN', totalPlaces: { gt: 1 }, departureDate: { gt: inDays(14) } },
        orderBy: { departureDate: 'asc' },
      })) ?? (await prisma.departure.create({ data: { packageId: pkg.id, departureDate: inDays(60), returnDate: inDays(65), totalPlaces: 40 } }));

    // UI-09 (KAN-134): a full date for the waiting list and a payment link for /pay/:token (see E2E_FULL). It comes
    // after the bookable date, so "Book now" and the agent's first departure stay the bookable one.
    let full = await prisma.departure.findFirst({
      where: { packageId: pkg.id, status: 'OPEN', totalPlaces: 1, departureDate: { gt: bookable.departureDate } },
    });
    if (!full) {
      const leaves = bookable.departureDate.getTime() + 30 * DAY;
      full = await prisma.departure.create({
        data: { packageId: pkg.id, departureDate: new Date(leaves), returnDate: new Date(leaves + 5 * DAY), totalPlaces: 1 },
      });
    }
    // An older one-place date (from a run when the bookable date was earlier) is closed, so it never comes first.
    await prisma.departure.updateMany({
      where: { packageId: pkg.id, status: 'OPEN', totalPlaces: 1, id: { not: full.id } },
      data: { status: 'CANCELLED', cancelReason: 'Smoke suite: replaced by a later full date' },
    });
    const holder = await prisma.customer.upsert({
      where: { email: E2E_FULL.holder.email },
      update: { status: 'ACTIVE' },
      create: { fullName: E2E_FULL.holder.name, email: E2E_FULL.holder.email, phone: '+961 70 000 090', phoneDigits: '96170000090', status: 'ACTIVE' },
    });
    // Held until the day before departure: the place stays taken and the link stays payable.
    const holdUntil = new Date(full.departureDate.getTime() - DAY);
    const held = { customerId: holder.id, departureId: full.id, status: 'PENDING', holdUntil, cancelledAt: null, cancelReason: null };
    const holding = await prisma.booking.upsert({
      where: { reference: E2E_FULL.reference },
      update: held,
      create: {
        ...held,
        reference: E2E_FULL.reference,
        channel: 'ONLINE',
        pricePerPerson: E2E_TRIP.price,
        totalPrice: E2E_TRIP.price,
        travelers: {
          create: {
            fullName: E2E_FULL.holder.name,
            dateOfBirth: new Date('1980-01-01'),
            passportNoEncrypted: encrypt('FH1234567'),
            passportLast3: '567',
            passportExpiry: new Date('2035-01-01'),
            price: E2E_TRIP.price,
          },
        },
      },
    });
    const tokenHash = createHash('sha256').update(E2E_FULL.payToken).digest('hex');
    await prisma.authToken.upsert({
      where: { tokenHash },
      update: { bookingId: holding.id, expiresAt: holdUntil, usedAt: null },
      create: { purpose: 'PAYMENT_LINK', tokenHash, bookingId: holding.id, expiresAt: holdUntil },
    });
    // The waiting-list customers start each run on no list.
    for (const [i, project] of config.projects.entries()) {
      const ar = arabicCustomer(project.name);
      await prisma.customer.upsert({
        where: { email: ar.email },
        update: { passwordHash: customerHash, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null, sessionsRevokedAt: null, language: 'ar' },
        create: { fullName: ar.name, email: ar.email, phone: `+961 71 100 00${i}`, phoneDigits: `9617110000${i}`, passwordHash: customerHash, status: 'ACTIVE', language: 'ar' },
      });
      const w = waitlistCustomer(project.name);
      const c = await prisma.customer.upsert({
        where: { email: w.email },
        update: { passwordHash: customerHash, status: 'ACTIVE', failedLoginCount: 0, lockedUntil: null, sessionsRevokedAt: null },
        create: { fullName: w.name, email: w.email, phone: `+961 70 000 1${i}0`, phoneDigits: `9617000001${i}0`, passwordHash: customerHash, status: 'ACTIVE' },
      });
      await prisma.waitlistEntry.deleteMany({ where: { customerId: c.id } });
    }
  } finally {
    await prisma.$disconnect();
  }
}

