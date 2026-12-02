// Customers belong to a branch. Branch staff see their own branch's customers (and those customers' online bookings);
// a customer with no branch is head office's. Customers choose their branch when they register.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m07brn');

let hamra;
let tripoli;
let closed;
let asNour; // Hamra agent
let asLayla; // Hamra administrator
let asOmar; // Tripoli agent
let asHead; // super admin
let rana; // Hamra customer
let karim; // Tripoli customer
let fadi; // no branch: head office's
beforeAll(async () => {
  await f.cleanup();
  hamra = await f.branch(`Hamra ${f.label}`);
  tripoli = await f.branch(`Tripoli ${f.label}`);
  closed = await f.branch(`Closed ${f.label}`);
  await prisma.branch.update({ where: { id: closed.id }, data: { active: false } });
  asNour = await f.loggedIn(app, await f.staff('AGENT', { fullName: 'Nour Saleh', branchId: hamra.id }));
  asLayla = await f.loggedIn(app, await f.staff('ADMINISTRATOR', { fullName: 'Layla Mansour', branchId: hamra.id }));
  asOmar = await f.loggedIn(app, await f.staff('AGENT', { fullName: 'Omar Itani', branchId: tripoli.id }));
  asHead = await f.loggedIn(app, await f.staff('SUPER_ADMIN', { fullName: 'Hicham Baydoun' }));
  rana = await f.customer({ fullName: 'Rana Scope', email: `rana.scope${f.domain}`, branchId: hamra.id });
  karim = await f.customer({ fullName: 'Karim Scope', email: `karim.scope${f.domain}`, branchId: tripoli.id });
  fadi = await f.customer({ fullName: 'Fadi Scope', email: `fadi.scope${f.domain}`, branchId: null });
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

const found = async (as, term) => (await as.get(`/api/v1/customers?search=${encodeURIComponent(term)}`).expect(200)).body.customers.map((c) => c.id);

describe('registration', () => {
  const person = (over = {}) => ({ fullName: 'Maya Scope', email: `maya${Date.now()}${Math.random().toString(36).slice(2, 6)}${f.domain}`, phone: '+961 70 123 456', password: 'Travel2027', ...over });

  test('the sign-up page lists the open branches, to anyone', async () => {
    const { branches } = (await request(app).get('/api/v1/branches/open').expect(200)).body;
    expect(branches).toEqual(expect.arrayContaining([{ id: hamra.id, name: hamra.name, city: 'Beirut' }]));
    expect(branches.map((b) => b.id)).not.toContain(closed.id);
  });

  test('a new customer must choose an open branch, and that branch then sees them', async () => {
    const none = await request(app).post('/api/v1/auth/register').send(person()).expect(400);
    expect(none.body.details.branchId).toEqual(['Choose the branch nearest to you.']);
    const shut = await request(app).post('/api/v1/auth/register').send(person({ branchId: closed.id })).expect(400);
    expect(shut.body.details.branchId).toEqual(['This branch is closed or no longer exists. Choose an open branch.']);

    const body = person({ branchId: hamra.id });
    await request(app).post('/api/v1/auth/register').send(body).expect(201);
    const row = await prisma.customer.findUnique({ where: { email: body.email } });
    expect(row.branchId).toBe(hamra.id);
    expect(await found(asNour, body.email)).toEqual([row.id]);
    expect(await found(asOmar, body.email)).toEqual([]);
  });
});

describe('who sees which customer', () => {
  test("branch staff find their branch's customers only; head office finds everyone", async () => {
    expect(await found(asNour, `.scope${f.domain}`)).toEqual([rana.id]);
    expect(await found(asLayla, `.scope${f.domain}`)).toEqual([rana.id]);
    expect(await found(asOmar, `.scope${f.domain}`)).toEqual([karim.id]);
    expect(await found(asHead, `.scope${f.domain}`)).toEqual(expect.arrayContaining([rana.id, karim.id, fadi.id]));
    // The newest-customers list (empty search) follows the same rule.
    const newest = (await asNour.get('/api/v1/customers').expect(200)).body.customers;
    expect(newest.every((c) => c.branchId === hamra.id)).toBe(true);
    expect(newest.find((c) => c.id === rana.id).branch).toEqual({ id: hamra.id, name: hamra.name });
  });

  test("another branch's customer, or head office's, does not exist for branch staff", async () => {
    await asNour.get(`/api/v1/customers/${karim.id}`).expect(404);
    await asNour.get(`/api/v1/customers/${fadi.id}`).expect(404);
    await asNour.patch(`/api/v1/customers/${karim.id}`).send({ fullName: 'Changed' }).expect(404);
    await asNour.get(`/api/v1/customers/${karim.id}/notes`).expect(404);
    await asNour.post(`/api/v1/customers/${karim.id}/notes`).send({ text: 'Hello' }).expect(404);
    const tag = await prisma.customerTag.create({ data: { name: `VIP ${f.label}` } });
    try {
      await asNour.put(`/api/v1/customers/${karim.id}/tags/${tag.id}`).expect(404);
      await asNour.put(`/api/v1/customers/${rana.id}/tags/${tag.id}`).expect(204);
    } finally {
      await prisma.customerTagLink.deleteMany({ where: { tagId: tag.id } });
      await prisma.customerTag.delete({ where: { id: tag.id } });
    }
    expect((await asNour.get(`/api/v1/customers/${rana.id}`).expect(200)).body.customer.id).toBe(rana.id);
    expect((await asHead.get(`/api/v1/customers/${fadi.id}`).expect(200)).body.customer.branch).toBeNull();
  });
});

describe('new customers and duplicates', () => {
  test("an agent's new customer joins the agent's branch, whatever the request says", async () => {
    const email = `walkin${Date.now()}${f.domain}`;
    const res = await asNour.post('/api/v1/customers').send({ fullName: 'Walk In', email, phone: '+961 71 000 001', branchId: tripoli.id }).expect(201);
    expect(res.body.customer.branchId).toBe(hamra.id);
  });

  test('head office chooses a branch, or none', async () => {
    const a = await asHead.post('/api/v1/customers').send({ fullName: 'Head A', email: `heada${Date.now()}${f.domain}`, phone: '+961 71 000 002', branchId: tripoli.id }).expect(201);
    expect(a.body.customer.branch).toEqual({ id: tripoli.id, name: tripoli.name });
    const b = await asHead.post('/api/v1/customers').send({ fullName: 'Head B', email: `headb${Date.now()}${f.domain}`, phone: '+961 71 000 003' }).expect(201);
    expect(b.body.customer.branchId).toBeNull();
    await asHead.post('/api/v1/customers').send({ fullName: 'Head C', email: `headc${Date.now()}${f.domain}`, phone: '+961 71 000 004', branchId: closed.id }).expect(400);
  });

  test("a taken email: the record's id for its own branch; only advice for another branch", async () => {
    const own = await asNour.post('/api/v1/customers').send({ fullName: 'Rana Again', email: rana.email, phone: '+961 70 123 456' }).expect(409);
    expect(own.body.details.customerId).toBe(rana.id);
    const other = await asNour.post('/api/v1/customers').send({ fullName: 'Karim Again', email: karim.email, phone: '+961 70 123 456' }).expect(409);
    expect(other.body.details.customerId).toBeUndefined();
    expect(other.body.error).toMatch(/another branch.*Ask a super admin to move them/);
  });
});

describe('moving a customer', () => {
  test('only head office moves a customer; the new branch sees them at once, the old one no longer', async () => {
    const moving = await f.customer({ fullName: 'Moving Scope', branchId: tripoli.id });
    await asLayla.put(`/api/v1/customers/${moving.id}/branch`).send({ branchId: hamra.id }).expect(403);
    await asNour.put(`/api/v1/customers/${moving.id}/branch`).send({ branchId: hamra.id }).expect(403);
    const res = await asHead.put(`/api/v1/customers/${moving.id}/branch`).send({ branchId: hamra.id }).expect(200);
    expect(res.body.message).toBe(`Moving Scope now belongs to ${hamra.name}.`);
    await asNour.get(`/api/v1/customers/${moving.id}`).expect(200);
    await asOmar.get(`/api/v1/customers/${moving.id}`).expect(404);
    await asHead.put(`/api/v1/customers/${moving.id}/branch`).send({ branchId: closed.id }).expect(400);
    const off = await asHead.put(`/api/v1/customers/${moving.id}/branch`).send({ branchId: null }).expect(200);
    expect(off.body.customer.branchId).toBeNull();
    await asNour.get(`/api/v1/customers/${moving.id}`).expect(404);
    await asHead.put(`/api/v1/customers/${moving.id}/branch`).send({}).expect(400);
  });

  test('a customer sees and changes their own branch on the profile', async () => {
    const asFadi = await f.loggedIn(app, fadi);
    const before = (await asFadi.get('/api/v1/profile/branch').expect(200)).body;
    expect(before.branch).toBeNull();
    expect(before.branches.map((b) => b.id)).toContain(tripoli.id);
    await asFadi.put('/api/v1/profile/branch').send({ branchId: closed.id }).expect(400);
    const after = (await asFadi.put('/api/v1/profile/branch').send({ branchId: tripoli.id }).expect(200)).body;
    expect(after.branch).toEqual({ id: tripoli.id, name: tripoli.name });
    await asOmar.get(`/api/v1/customers/${fadi.id}`).expect(200);
    await asNour.get('/api/v1/profile/branch').expect(403);
    await prisma.customer.update({ where: { id: fadi.id }, data: { branchId: null } });
  });
});

describe("a departure's waiting list and rooming list", () => {
  test("branch staff see their own customers and bookings; head office sees the whole departure", async () => {
    const trip = await f.trip({ places: 30 });
    const waitRana = await prisma.waitlistEntry.create({ data: { departureId: trip.departure.id, customerId: rana.id, travelers: 1 } });
    const waitKarim = await prisma.waitlistEntry.create({ data: { departureId: trip.departure.id, customerId: karim.id, travelers: 1 } });
    const listed = async (as) => (await as.get(`/api/v1/departures/${trip.departure.id}/waitlist`).expect(200)).body.entries.map((e) => e.id);
    expect(await listed(asNour)).toEqual([waitRana.id]);
    expect(await listed(asOmar)).toEqual([waitKarim.id]);
    expect(await listed(asHead)).toEqual([waitRana.id, waitKarim.id]);
    await asNour.post(`/api/v1/waitlist/${waitKarim.id}/offer`).expect(404);

    const ranas = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED' }); // online, Hamra's customer
    const karims = await f.booking({ departure: trip.departure, customerId: karim.id, status: 'CONFIRMED' }); // online, Tripoli's
    const refs = async (as) => (await as.get(`/api/v1/departures/${trip.departure.id}/rooming-list`).expect(200)).body.rooms.map((r) => r.reference);
    expect(await refs(asNour)).toEqual([ranas.reference]);
    expect(await refs(asOmar)).toEqual([karims.reference]);
    expect((await refs(asHead)).sort()).toEqual([ranas.reference, karims.reference].sort());
  });
});
