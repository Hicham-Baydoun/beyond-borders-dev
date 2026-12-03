const bcrypt = require('bcryptjs');
const { randomUUID } = require('node:crypto');
const prisma = require('../../lib/prisma');
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');
const { toTravelerDto } = require('../../lib/passport');
const { createPdf } = require('../../adapters/pdf');
const { badRequest, unauthorized, conflict, notFound } = require('../../lib/errors');
const { Events, emit } = require('../../lib/eventBus');

// M7 loads this module (accounts' service), so it is loaded on first use.
const customers = () => require('../m07-customers/service');

// This address is an internal tombstone; it never receives mail or represents the former address.
async function remove(id, password) {
  const customer = await prisma.customer.findUnique({ where: { id }, select: { passwordHash: true } });
  if (!customer?.passwordHash || !await bcrypt.compare(password, customer.passwordHash)) {
    // 400, not 401: the site treats a 401 as an ended session and would log the customer out over a typo.
    throw badRequest('This password is not right. Enter your current password and try again.', { password: ['This password is not right.'] });
  }
  await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM customer WHERE id = ${id} FOR UPDATE`;
    const active = await tx.booking.findFirst({ where: { customerId: id, status: { in: ['PENDING', 'CONFIRMED'] },
      departure: { returnDate: { gt: new Date(agencyToday()) } } }, select: { id: true } });
    if (active) throw conflict('Cancel your upcoming trip or contact the agency before closing your account.', { code: 'UPCOMING_TRIP' });
    const updated = await tx.customer.updateMany({ where: { id, passwordHash: customer.passwordHash }, data: {
      fullName: 'Deleted customer', email: randomUUID() + '@deleted.invalid', phone: '', phoneDigits: '',
      status: 'DEACTIVATED', passwordHash: null, sessionsRevokedAt: clock.now(), deletedAt: clock.now(), lockedUntil: null, failedLoginCount: 0,
    } });
    if (!updated.count) throw unauthorized('Your account changed. Sign in again before closing it.');
    await tx.authToken.deleteMany({ where: { customerId: id } });
    await customers().removeSavedTravelersOf(id, tx); // ENH-07 (KAN-112): saved travelers and their passports
    // connect-pg-simple creates this table on first use. Test sessions use the in-memory store.
    const [table] = await tx.$queryRaw`SELECT to_regclass('user_session')::text AS name`;
    if (table.name) await tx.$executeRaw`DELETE FROM user_session WHERE sess->'user'->>'kind' = 'CUSTOMER' AND sess->'user'->>'id' = ${String(id)}`;
    await require('../m07-customers/service').removeSavedTrips(id, tx); // ENH-08 (KAN-113)
  });
  emit(Events.CUSTOMER_DELETED, { entity: 'customer' });
}

async function exportData(id) {
  const data = await prisma.customer.findUnique({ where: { id }, select: {
    fullName: true, email: true, phone: true, createdAt: true, bookings: {
      orderBy: { id: 'asc' }, select: { reference: true, status: true, totalPrice: true, currency: true, createdAt: true,
        departure: { select: { departureDate: true, returnDate: true, package: { select: { title: true } } } },
        travelers: { select: { id: true, fullName: true, dateOfBirth: true, passportExpiry: true, passportLast3: true } },
        payments: { select: { type: true, amount: true, currency: true, method: true, receiptNo: true, refundStatus: true, paidOn: true } },
        review: { select: { rating: true, comment: true, createdAt: true } } },
    },
  } });
  if (!data) throw notFound();
  const { bookings, ...profile } = data;
  return {
    profile,
    bookings: bookings.map(b => ({ ...b, travelers: b.travelers.map(t => toTravelerDto(t, 'CUSTOMER')) })),
    savedTravelers: await customers().listSavedTravelers(id), // ENH-07: passports masked, as on the profile page
  };
}
function toPdf({ profile, bookings, savedTravelers = [] }) {
  const doc = createPdf({ title: 'My Beyond Borders data' });
  doc.text('My Beyond Borders data', { size: 18, bold: true }).text(profile.fullName).text(profile.email).text(profile.phone)
    .text('Joined ' + profile.createdAt.toISOString().slice(0, 10));
  for (const b of bookings) {
    doc.space().text(b.reference + ' — ' + b.departure.package.title, { bold: true }).text(b.status + ' | ' + b.currency + ' ' + b.totalPrice)
      .text('Booked ' + b.createdAt.toISOString().slice(0, 10) + ' | Trip ' + b.departure.departureDate.toISOString().slice(0, 10) + ' to ' + b.departure.returnDate.toISOString().slice(0, 10));
    for (const t of b.travelers) doc.text(t.fullName + ' | Born ' + t.dateOfBirth.toISOString().slice(0, 10) + ' | Passport ' + t.passportNo + ' expires ' + t.passportExpiry.toISOString().slice(0, 10));
    for (const p of b.payments) doc.text([p.paidOn.toISOString().slice(0, 10), p.type, p.currency, p.amount, p.method, p.receiptNo, p.refundStatus].filter(Boolean).join(' | '));
    if (b.review) doc.text('Review ' + b.review.rating + '/5 | ' + b.review.createdAt.toISOString().slice(0, 10) + ' | ' + (b.review.comment || ''));
  }
  if (savedTravelers.length) {
    doc.space().text('Saved travelers', { bold: true });
    for (const t of savedTravelers) doc.text(t.fullName + ' | Born ' + t.dateOfBirth + ' | Passport ' + t.passportNo + ' expires ' + t.passportExpiry);
  }
  return doc.toBuffer();
}
module.exports = { exportData, remove, toPdf };
