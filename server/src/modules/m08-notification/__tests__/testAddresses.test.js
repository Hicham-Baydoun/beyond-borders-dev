// KAN-129: on the live site, emails to test accounts (.test addresses) are recorded but never sent.
const env = require('../../../config/env');
const prisma = require('../../../lib/prisma');
const mailer = require('../../../lib/mailer');
const notification = require('../service');

const ADDRESS = `tester.outbox${Date.now()}@bbtravel.test`;
afterEach(() => {
  env.NODE_ENV = 'test';
});
afterAll(async () => {
  await prisma.emailMessage.deleteMany({ where: { recipient: ADDRESS } });
  await prisma.$disconnect();
});

test('in production, an email to a test address is recorded as handled, never sent, and not counted', async () => {
  const before = mailer.sent.length;
  const reserve = jest.spyOn(require('../repository'), 'reserve'); // the day's limit (MAIL_DAILY_LIMIT)
  env.NODE_ENV = 'production';
  try {
    const row = await notification.queue({ to: ADDRESS, subject: 'Your booking is confirmed', html: '<p>Hello</p>' });
    expect(row.status).toBe('SENT');
    expect(row.lastError).toMatch(/test address/);
    expect(mailer.sent.length).toBe(before);
    expect(reserve).not.toHaveBeenCalled();
  } finally {
    reserve.mockRestore();
  }
});

test('outside production (Mailpit in development, memory in tests) the email is sent as usual', async () => {
  const before = mailer.sent.length;
  const row = await notification.queue({ to: ADDRESS, subject: 'Your receipt', html: '<p>Hello</p>' });
  expect(row.status).toBe('SENT');
  expect(row.lastError).toBeNull();
  expect(mailer.sent.length).toBe(before + 1);
});

test('the first emails of a day can start together: the day counter is created once, every send is counted', async () => {
  const repo = require('../repository');
  // Days no other test uses; 20 sends at once on each, the way the confirmation and the receipt start together.
  const days = ['2031-01-01', '2031-01-02', '2031-01-03', '2031-01-04', '2031-01-05'];
  await prisma.mailBudget.deleteMany({ where: { day: { in: days } } });
  for (const day of days) {
    const reserved = await Promise.all(Array.from({ length: 20 }, () => repo.reserve(day, 100)));
    expect(reserved.sort((x, y) => x - y)).toEqual(Array.from({ length: 20 }, (_, i) => i + 1));
  }
  await prisma.mailBudget.deleteMany({ where: { day: { in: days } } });
});
