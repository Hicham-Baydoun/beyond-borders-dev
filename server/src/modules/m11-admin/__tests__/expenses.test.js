// BRN-05 (KAN-98): branch expenses. Branch administrators: their own branch only; super admin: every branch.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');
const admin = require('../service');

const app = createApp();
const f = fixtures('m11exp');

async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
}

let hamra;
let tripoli;
let layla;
let hicham;
beforeAll(async () => {
  await f.cleanup();
  hamra = await f.branch(`Hamra ${f.label}`);
  tripoli = await f.branch(`Tripoli ${f.label}`);
  layla = await f.staff('ADMINISTRATOR', { fullName: 'Layla Mansour', branchId: hamra.id });
  hicham = await f.staff('SUPER_ADMIN', { fullName: 'Hicham Baydoun' });
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('BRN-05 branch expenses', () => {
  test('Layla adds $1,200 rent for March 2027 to her branch, even if she names another branch; she cannot see Tripoli', async () => {
    const asLayla = await f.loggedIn(app, layla);
    const res = await asLayla.post('/api/v1/admin/expenses').send({ branchId: tripoli.id, month: '2027-03', category: 'RENT', amount: '1200', note: 'March rent' }).expect(201);
    expect(res.body.expense).toMatchObject({ branch: { id: hamra.id }, month: '2027-03', category: 'RENT', amount: '1200.00', createdBy: 'Layla Mansour' });

    const asHicham = await f.loggedIn(app, hicham);
    const tri = (await asHicham.post('/api/v1/admin/expenses').send({ branchId: tripoli.id, month: '2027-03', category: 'SALARIES', amount: '3000' }).expect(201)).body.expense;
    const mine = (await asLayla.get('/api/v1/admin/expenses?from=2027-03&to=2027-03').expect(200)).body.expenses;
    expect(mine.map((e) => e.branch.id)).toEqual([hamra.id]);
    await asLayla.patch(`/api/v1/admin/expenses/${tri.id}`).send({ amount: '1' }).expect(404);
    await asLayla.delete(`/api/v1/admin/expenses/${tri.id}`).expect(404);
  });

  test('Hicham sees both branches and the per-branch March totals; a super admin must choose a branch', async () => {
    const asHicham = await f.loggedIn(app, hicham);
    const all = (await asHicham.get('/api/v1/admin/expenses?from=2027-03&to=2027-03').expect(200)).body.expenses;
    expect(new Set(all.filter((e) => [hamra.id, tripoli.id].includes(e.branch.id)).map((e) => e.branch.id))).toEqual(new Set([hamra.id, tripoli.id]));
    const totals = await admin.getExpenseTotals({ from: '2027-03', to: '2027-03' });
    expect(totals).toEqual(expect.arrayContaining([
      { branchId: hamra.id, month: '2027-03', total: '1200.00' },
      { branchId: tripoli.id, month: '2027-03', total: '3000.00' },
    ]));
    expect((await asHicham.post('/api/v1/admin/expenses').send({ month: '2027-03', category: 'RENT', amount: '10' }).expect(400)).body.details.branchId).toEqual(['Choose the branch this expense belongs to.']);
  });

  test('every add, edit and delete creates an audit entry; amounts must be above 0; agents get 403', async () => {
    const asLayla = await f.loggedIn(app, layla);
    const e = (await asLayla.post('/api/v1/admin/expenses').send({ month: '2027-04', category: 'MARKETING', amount: '250' }).expect(201)).body.expense;
    await asLayla.patch(`/api/v1/admin/expenses/${e.id}`).send({ amount: '275.50' }).expect(200);
    await asLayla.delete(`/api/v1/admin/expenses/${e.id}`).expect(200);
    for (const action of ['expense.added', 'expense.changed', 'expense.deleted']) {
      await waitFor(() => prisma.auditLogEntry.findFirst({ where: { action, entity: 'expense', entityId: String(e.id), actorName: 'Layla Mansour' } }));
    }
    await asLayla.post('/api/v1/admin/expenses').send({ month: '2027-04', category: 'RENT', amount: '0' }).expect(400);
    await asLayla.post('/api/v1/admin/expenses').send({ month: '2027-13', category: 'RENT', amount: '10' }).expect(400);
    await (await f.loggedIn(app, await f.staff('AGENT', { branchId: hamra.id }))).get('/api/v1/admin/expenses').expect(403);
  });
});
