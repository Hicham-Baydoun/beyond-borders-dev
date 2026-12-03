// FR-ADM-01 every important action is logged by the event listener; FR-ADM-02 read-only viewer for administrators.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const { fixtures } = require('../../../../tests/fixtures');
const bookings = require('../../m04-booking/service');

const app = createApp();
const f = fixtures('m11audit');

// Listeners run after the request answers; wait until the entry is there.
async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
}
const entry = (where) => waitFor(() => prisma.auditLogEntry.findFirst({ where, orderBy: { id: 'desc' } }));

let admin;
let asAdmin;
let nour;
let rana;
beforeAll(async () => {
  await f.cleanup();
  admin = await f.staff('SUPER_ADMIN', { fullName: 'Audit Admin' });
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh' });
  rana = await f.customer({ fullName: 'Rana Khoury' });
  asAdmin = await f.loggedIn(app, admin);
});
afterEach(() => clock.reset());
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-ADM-01 the audit log', () => {
  test('TC-ADM-01-01: login, booking change, office payment, price change and staff change each make an entry with user, time, action and record', async () => {
    const asNour = await f.loggedIn(app, nour);
    expect(await entry({ action: 'auth.login.succeeded', actorType: 'STAFF', actorId: nour.id })).toMatchObject({ actorType: 'STAFF', actorName: 'Nour Saleh', entity: 'staff' });

    const t = await f.trip({ price: 890, departures: [['2027-07-03', '2027-07-08']] });
    const b = await f.booking({ departure: t.departure, customerId: rana.id, total: 890, holdUntil: new Date(Date.now() + 3_600_000) });
    await asNour.post('/api/v1/payments/office').send({ reference: b.reference, amount: '890', method: 'CASH', paidOn: new Date().toISOString().slice(0, 10), receiptNo: 'R-AUDIT-1' }).expect(201);
    expect(await entry({ action: 'payment.received', entityId: b.reference })).toMatchObject({ actorName: 'Nour Saleh', entity: 'booking' });
    const status = await entry({ action: 'booking.status_changed', entityId: b.reference });
    expect(status.details).toMatchObject({ from: 'PENDING', to: 'CONFIRMED' });
    expect(status.createdAt).toBeInstanceOf(Date);

    await asAdmin.patch(`/api/v1/packages/${t.pkg.id}`).send({ pricePerPerson: '920' }).expect(200);
    expect(await entry({ action: 'catalog.changed', entity: 'package', entityId: String(t.pkg.id) })).toMatchObject({ actorName: 'Audit Admin' });

    await asAdmin.patch(`/api/v1/staff/${nour.id}`).send({ fullName: 'Nour Saleh-Haddad' }).expect(200);
    expect(await entry({ action: 'staff.updated', entityId: String(nour.id) })).toMatchObject({ actorName: 'Audit Admin', entity: 'staff' });
  });

  test('TC-ADM-01-02: a hold expiry is logged as System; a failed login records the email, never the password', async () => {
    const t = await f.trip();
    const b = await f.booking({ departure: t.departure, customerId: rana.id, holdUntil: new Date(Date.now() - 60_000) });
    await bookings.expireHolds();
    expect(await entry({ action: 'booking.status_changed', entityId: b.reference })).toMatchObject({ actorType: 'SYSTEM', actorName: 'System' });

    const email = `nobody${f.domain}`;
    await request(app).post('/api/v1/auth/login').send({ email, password: 'Secret#2027' }).expect(401);
    const failed = await entry({ action: 'auth.login.failed', actorName: email });
    expect(failed.actorType).toBe('VISITOR');
    expect(JSON.stringify({ ...failed, id: String(failed.id) })).not.toContain('Secret#2027');
  });
});

describe('FR-ADM-02 read-only viewer', () => {
  test('TC-ADM-02-01: filter by user, by booking reference and by day', async () => {
    const byUser = await asAdmin.get('/api/v1/admin/audit?actor=nour%20saleh').expect(200);
    expect(byUser.body.entries.length).toBeGreaterThan(0);
    expect(byUser.body.entries.every((e) => /nour saleh/i.test(e.actorName))).toBe(true);

    const t = await f.trip();
    const b = await f.booking({ departure: t.departure, customerId: rana.id, holdUntil: new Date(Date.now() - 60_000) });
    await bookings.expireHolds();
    await entry({ entityId: b.reference });
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Beirut' });
    const byRecord = await asAdmin.get(`/api/v1/admin/audit?entityId=${b.reference.toLowerCase()}&from=${today}&to=${today}`).expect(200);
    expect(byRecord.body.entries.map((e) => e.entityId)).toEqual([b.reference]);
    expect(byRecord.body).toMatchObject({ page: 1, pageSize: 50, total: 1 });
    const yesterday = new Date(Date.now() - 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Asia/Beirut' });
    expect((await asAdmin.get(`/api/v1/admin/audit?entityId=${b.reference}&to=${yesterday}`).expect(200)).body.entries).toEqual([]);
    await asAdmin.get(`/api/v1/admin/audit?from=${today}&to=${yesterday}`).expect(400);
  });

  test('TC-ADM-02-02: no route changes the log (405) and the database refuses UPDATE and DELETE', async () => {
    const one = await prisma.auditLogEntry.findFirst({ orderBy: { id: 'desc' } });
    await asAdmin.delete(`/api/v1/admin/audit/${one.id}`).expect(405);
    await asAdmin.patch(`/api/v1/admin/audit/${one.id}`).send({ action: 'x' }).expect(405);
    await expect(prisma.$executeRaw`UPDATE audit_log_entry SET action = 'x' WHERE id = ${one.id}`).rejects.toThrow(/permission denied for table audit_log_entry/);
    await expect(prisma.$executeRaw`DELETE FROM audit_log_entry WHERE id = ${one.id}`).rejects.toThrow(/permission denied for table audit_log_entry/);
    await expect(prisma.$executeRaw`TRUNCATE audit_log_entry`).rejects.toThrow(/permission denied/);
    expect(await prisma.auditLogEntry.findUnique({ where: { id: one.id } })).toMatchObject({ action: one.action });
  });

  test('TC-ADM-02-03: an agent gets 403; a customer too', async () => {
    await (await f.loggedIn(app, nour)).get('/api/v1/admin/audit').expect(403);
    await (await f.loggedIn(app, rana)).get('/api/v1/admin/audit').expect(403);
  });
});
