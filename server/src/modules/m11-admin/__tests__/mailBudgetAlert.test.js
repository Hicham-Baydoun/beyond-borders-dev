// KAN-123: the daily mail budget alert. The check on admin_alert.kind used to refuse MAIL_BUDGET.
const prisma = require('../../../lib/prisma');
const alerts = require('../alerts');

const DAY = '2031-12-01'; // a day no other test uses
afterAll(async () => {
  await prisma.adminAlert.deleteMany({ where: { budgetDay: DAY } });
  await prisma.$disconnect();
});

test('the budget alert is saved once per day', async () => {
  await alerts.mailBudgetAlert(DAY, 80, 100);
  await alerts.mailBudgetAlert(DAY, 95, 100); // the same day again: no second alert
  const rows = await prisma.adminAlert.findMany({ where: { budgetDay: DAY } });
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ kind: 'MAIL_BUDGET', message: 'Daily mail usage reached 80 of 100. Check the outbox.' });
});
