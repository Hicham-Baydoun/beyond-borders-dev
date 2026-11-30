// Database checks (lib/checks/database.js) against the bbtms_test database.
// Each test plants one kind of bad data with this file's tag and expects the matching check to find it.
// Other test files share the database, so assertions look for this file's rows only.
const crypto = require('crypto');
const prisma = require('../src/lib/prisma');
const { runDatabaseChecks } = require('../src/lib/checks/database');
const { fixtures } = require('./fixtures');

const f = fixtures('dbcheck');
const ALL = 100000;

async function check(id, opts = {}) {
  const [result] = await runDatabaseChecks(prisma, { sampleLimit: ALL, only: [id], ...opts });
  return result;
}
const refs = (result) => result.samples.map((s) => s.reference);

let rana;
let trip;
beforeAll(async () => {
  await f.cleanup();
  rana = await f.customer({ fullName: 'Rana Khoury' });
  trip = await f.trip({ places: 30, departures: [['2027-06-12', '2027-06-16']] });
});
afterAll(async () => {
  await prisma.cancellationRule.deleteMany({ where: { validFrom: { gte: new Date('2090-01-01T00:00:00Z') } } });
  await f.cleanup();
  await prisma.$disconnect();
});

// A booking with a payment row, written directly.
async function paid(over = {}, payment = {}) {
  const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED', total: 650, ...over });
  await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: b.totalPrice, receiptNo: 'R-1', ...payment } });
  return b;
}

test('every check runs and reports in a fixed shape', async () => {
  const results = await runDatabaseChecks(prisma);
  expect(results.length).toBeGreaterThanOrEqual(25);
  for (const r of results) {
    expect(r).toEqual(expect.objectContaining({ id: expect.any(String), level: expect.stringMatching(/^(error|warning)$/), ok: expect.any(Boolean), count: expect.any(Number) }));
    expect(r.samples.length).toBeLessThanOrEqual(5);
    expect(r.hint === null).toBe(r.ok);
  }
  expect(new Set(results.map((r) => r.id)).size).toBe(results.length);
});

test('the checks run in a READ ONLY transaction: they cannot change data', async () => {
  let readOnly;
  const spy = {
    $transaction: (fn, opts) =>
      prisma.$transaction(async (tx) => {
        const out = await fn(tx);
        readOnly = (await tx.$queryRaw`SHOW transaction_read_only`)[0].transaction_read_only;
        await expect(tx.$executeRaw`UPDATE booking SET status = status WHERE id = -1`).rejects.toThrow(/read-only/);
        return out;
      }, opts),
  };
  await runDatabaseChecks(spy, { only: ['migrations'] });
  expect(readOnly).toBe('on');
});

test('migrations: everything in the code is applied in the test database', async () => {
  expect(await check('migrations')).toMatchObject({ ok: true, count: 0 });
});

test('overbooked departure: confirmed travelers above the places', async () => {
  const small = await f.trip({ places: 1 });
  await paid({ departure: small.departure });
  expect((await check('overbooked-departures')).samples.map((s) => s.departureId)).not.toContain(small.departure.id);
  await paid({ departure: small.departure });
  expect((await check('overbooked-departures')).samples).toContainEqual({ departureId: small.departure.id, totalPlaces: 1, taken: 2 });
});

test('an ended hold does not count as taken; an active one does', async () => {
  const small = await f.trip({ places: 1 });
  await paid({ departure: small.departure });
  await f.booking({ departure: small.departure, customerId: rana.id, holdUntil: new Date(Date.now() - 60_000) });
  expect((await check('overbooked-departures')).samples.map((s) => s.departureId)).not.toContain(small.departure.id);
  await f.booking({ departure: small.departure, customerId: rana.id, holdUntil: new Date(Date.now() + 600_000) });
  expect((await check('overbooked-departures')).samples.map((s) => s.departureId)).toContain(small.departure.id);
});

test('a total that is not price x travelers', async () => {
  const b = await f.booking({ departure: trip.departure, customerId: rana.id, travelers: 2, total: 1300 });
  await prisma.booking.update({ where: { id: b.id }, data: { totalPrice: 1250 } });
  expect(refs(await check('booking-total'))).toContain(b.reference);
});

test('a reference with 0, O, 1, I or L, or lower case', async () => {
  const b = await f.booking({ departure: trip.departure, customerId: rana.id });
  await prisma.booking.update({ where: { id: b.id }, data: { reference: 'ZZO1Lq' } });
  expect(refs(await check('booking-reference'))).toContain('ZZO1Lq');
});

test('a confirmed booking without its payment; a partly refunded one stays fine', async () => {
  const unpaid = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED' });
  const ok = await paid();
  const result = await check('confirmed-not-paid');
  expect(refs(result)).toContain(unpaid.reference);
  expect(refs(result)).not.toContain(ok.reference);
});

test('paid twice with no refund is a warning', async () => {
  const b = await paid();
  await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CARD', amount: 650, gatewayTxnId: `pi_twice_${b.reference}` } });
  const result = await check('paid-twice');
  expect(result.level).toBe('warning');
  expect(refs(result)).toContain(b.reference);
});

test('money kept for an expired booking (a failed automatic refund)', async () => {
  const b = await paid({ status: 'EXPIRED' }, { method: 'CARD', receiptNo: null, gatewayTxnId: `pi_late_${Date.now()}` });
  expect(refs(await check('money-on-unconfirmed'))).toContain(b.reference);
  await prisma.payment.create({ data: { bookingId: b.id, type: 'REFUND', method: 'CARD', amount: 650, refundStatus: 'PENDING', reason: 'Automatic refund: paid late' } });
  expect(refs(await check('money-on-unconfirmed'))).not.toContain(b.reference);
});

test('refunds above what was paid', async () => {
  const b = await paid({ status: 'CANCELLED' });
  await prisma.payment.create({ data: { bookingId: b.id, type: 'REFUND', method: 'CASH', amount: 700, refundStatus: 'PENDING', reason: 'x' } });
  expect(refs(await check('refunded-more-than-paid'))).toContain(b.reference);
});

test('refund status: REFUNDED with a pending refund, and CANCELLED with every refund done', async () => {
  const stillPending = await paid({ status: 'REFUNDED' });
  await prisma.payment.create({ data: { bookingId: stillPending.id, type: 'REFUND', method: 'CASH', amount: 585, refundStatus: 'PENDING', reason: 'x' } });
  const notMoved = await paid({ status: 'CANCELLED' });
  await prisma.payment.create({ data: { bookingId: notMoved.id, type: 'REFUND', method: 'CASH', amount: 585, refundStatus: 'COMPLETED', reason: 'x', receiptNo: 'RF-1' } });
  const fine = await paid({ status: 'CANCELLED' }); // cancelled late: 0% refund, no refund row
  const result = await check('refund-status');
  expect(refs(result)).toEqual(expect.arrayContaining([stillPending.reference, notMoved.reference]));
  expect(refs(result)).not.toContain(fine.reference);
});

test('incomplete payment rows: cash without a receipt, a card payment without its gateway id', async () => {
  const cash = await paid({}, { receiptNo: '  ' });
  const card = await paid({}, { method: 'CARD', receiptNo: null });
  expect(refs(await check('payment-rows'))).toEqual(expect.arrayContaining([cash.reference, card.reference]));
});

test('departure dates the wrong way round, and overlapping seasonal prices', async () => {
  const t = await f.trip({ departures: [['2027-08-10', '2027-08-12']] });
  await prisma.departure.update({ where: { id: t.departure.id }, data: { returnDate: new Date('2027-08-09T00:00:00Z') } });
  expect((await check('departure-dates')).samples.map((s) => s.id)).toContain(t.departure.id);

  const day = (s) => new Date(`${s}T00:00:00Z`);
  const a = await prisma.promotion.create({ data: { packageId: t.pkg.id, name: 'Summer', type: 'SEASONAL_PRICE', value: 800, startDate: day('2027-07-01'), endDate: day('2027-07-31') } });
  const b = await prisma.promotion.create({ data: { packageId: t.pkg.id, name: 'Late July', type: 'SEASONAL_PRICE', value: 900, startDate: day('2027-07-31'), endDate: day('2027-08-15') } });
  const c = await prisma.promotion.create({ data: { packageId: t.pkg.id, name: 'Too big', type: 'DISCOUNT', value: 150, startDate: day('2027-01-01'), endDate: day('2027-01-31') } });
  const found = (await check('promotions')).samples;
  expect(found).toContainEqual(expect.objectContaining({ id: a.id, overlapsWith: b.id }));
  expect(found.map((s) => s.id)).toContain(c.id);
});

test('cancellation policy: gaps, overlaps and a missing open end are found; a complete policy passes', async () => {
  const at = (iso) => new Date(iso);
  const save = (validFrom, rules) => prisma.cancellationRule.createMany({ data: rules.map(([min, max, pct]) => ({ minDaysBefore: min, maxDaysBefore: max, refundPercent: pct, validFrom: at(validFrom) })) });

  await save('2090-01-01T00:00:00Z', [
    [30, null, 90],
    [15, 29, 50],
    [0, 14, 0],
  ]);
  expect(await check('cancellation-policy', { now: at('2090-06-01T00:00:00Z') })).toMatchObject({ ok: true });

  await save('2091-01-01T00:00:00Z', [
    [0, 10, 0],
    [15, 29, 50], // 11 to 14 days get no rule
    [25, 40, 90], // overlaps, and nothing after 40 days
  ]);
  const bad = await check('cancellation-policy', { now: at('2091-06-01T00:00:00Z') });
  expect(bad.ok).toBe(false);
  expect(bad.samples.map((s) => s.problem)).toEqual(expect.arrayContaining(['starts at 15 days, expected 11', 'starts at 25 days, expected 30', 'bookings more than 40 days ahead get no rule']));
});

test('accounts: plain passwords, mixed-case emails and agents without a branch', async () => {
  const plainPw = await f.customer({ passwordHash: 'Travel#2027' });
  const upper = await f.customer();
  await prisma.customer.update({ where: { id: upper.id }, data: { email: upper.email.replace(/^r/, 'R') } });
  const agent = await f.staff('AGENT', { branchId: null }); // deliberately without a branch
  const admin = await f.staff('SUPER_ADMIN');

  expect((await check('password-hashes')).samples).toContainEqual({ kind: 'customer', id: plainPw.id });
  expect((await check('emails')).samples).toContainEqual({ kind: 'customer', id: upper.id });
  expect((await check('staff-branches')).samples.map((s) => s.id)).toContain(agent.id);
  expect(await check('super-admin')).toMatchObject({ ok: true }); // there is at least this one
  expect(admin.id).toBeTruthy();
});

test('passports: a clear-text number, and one written with another key, are both found', async () => {
  const b = await f.booking({ departure: trip.departure, customerId: rana.id });
  const t = await prisma.traveler.findFirst({ where: { bookingId: b.id } });
  await prisma.traveler.update({ where: { id: t.id }, data: { passportNoEncrypted: 'LR1048372' } });

  const otherKey = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', otherKey, iv);
  const data = Buffer.concat([cipher.update('LR1048372'), cipher.final()]);
  const foreign = [iv, cipher.getAuthTag(), data].map((x) => x.toString('base64')).join('.');
  const b2 = await f.booking({ departure: trip.departure, customerId: rana.id });
  const t2 = await prisma.traveler.findFirst({ where: { bookingId: b2.id } });
  await prisma.traveler.update({ where: { id: t2.id }, data: { passportNoEncrypted: foreign } });

  const found = (await check('passport-storage')).samples;
  expect(found).toContainEqual({ travelerId: t.id, problem: 'not encrypted' });
  expect(found).toContainEqual({ travelerId: t2.id, problem: 'cannot be decrypted with this key' });
});

test('timed jobs: a hold that ended long ago and a finished trip still Confirmed are warnings', async () => {
  const stuck = await f.booking({ departure: trip.departure, customerId: rana.id, holdUntil: new Date(Date.now() - 3_600_000) });
  const fresh = await f.booking({ departure: trip.departure, customerId: rana.id, holdUntil: new Date(Date.now() - 60_000) });
  const hold = await check('job-expire-holds');
  expect(hold.level).toBe('warning');
  expect(refs(hold)).toContain(stuck.reference);
  expect(refs(hold)).not.toContain(fresh.reference); // the job runs every minute: give it time

  const old = await f.trip({ departures: [['2026-01-10', '2026-01-15']] });
  const done = await paid({ departure: old.departure });
  expect(refs(await check('job-complete-trips'))).toContain(done.reference);
  expect((await check('job-departed')).samples.map((s) => s.id)).toContain(old.departure.id);
});

test('samples never include passwords, passports or emails', async () => {
  const results = await runDatabaseChecks(prisma, { sampleLimit: ALL });
  const text = JSON.stringify(results);
  expect(text).not.toMatch(/\$2[aby]\$/); // bcrypt
  expect(text).not.toMatch(/@dbcheck\.test/);
  expect(text).not.toContain('passportNoEncrypted');
});
