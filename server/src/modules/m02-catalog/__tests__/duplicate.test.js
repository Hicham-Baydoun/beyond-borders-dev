// KAN-121 with KAN-107 and KAN-108: a duplicated package keeps its child, infant and single room prices.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m02dup');
let copyId;
afterAll(async () => {
  if (copyId) {
    await prisma.photo.deleteMany({ where: { packageId: copyId } });
    await prisma.package.deleteMany({ where: { id: copyId } });
  }
  await f.cleanup();
  await prisma.$disconnect();
});

test('the copy has the same age rates and single supplement, and starts archived', async () => {
  const { pkg } = await f.trip({ price: 650 });
  await prisma.package.update({ where: { id: pkg.id }, data: { childPercent: 70, infantPercent: 10, singleSupplement: 180 } });
  const asAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
  const copy = (await asAdmin.post(`/api/v1/packages/${pkg.id}/duplicate`).expect(201)).body.package;
  copyId = copy.id;
  const row = await prisma.package.findUnique({ where: { id: copy.id } });
  expect(row).toMatchObject({ status: 'ARCHIVED', childPercent: 70, infantPercent: 10 });
  expect(row.singleSupplement.toFixed(2)).toBe('180.00');
});
