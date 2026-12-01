// KAN-123: the day's email counter (MAIL_DAILY_LIMIT). The first emails of a day can start together, for example a
// booking confirmation and its receipt: the day's row must be created once and every send counted.
const prisma = require('../../../lib/prisma');
const repo = require('../repository');

const DAYS = ['2031-01-01', '2031-01-02', '2031-01-03', '2031-01-04', '2031-01-05']; // days no other test uses
afterAll(async () => {
  await prisma.mailBudget.deleteMany({ where: { day: { in: DAYS } } });
  await prisma.$disconnect();
});

test('20 sends starting a day at once: the counter is created once and counts 1 to 20', async () => {
  await prisma.mailBudget.deleteMany({ where: { day: { in: DAYS } } });
  for (const day of DAYS) {
    const reserved = await Promise.all(Array.from({ length: 20 }, () => repo.reserve(day, 100)));
    expect(reserved.sort((a, b) => a - b)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  }
});

test('the limit holds: past it, a send gets no place', async () => {
  const day = DAYS[0];
  await prisma.mailBudget.deleteMany({ where: { day } });
  const reserved = await Promise.all(Array.from({ length: 5 }, () => repo.reserve(day, 3)));
  expect(reserved.filter((r) => r !== null).sort()).toEqual([1, 2, 3]);
  expect(reserved.filter((r) => r === null)).toHaveLength(2);
});
