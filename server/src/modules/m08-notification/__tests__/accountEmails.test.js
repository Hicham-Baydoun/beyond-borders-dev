// NOT-05 (KAN-103): account emails go through the outbox, so a mail-server outage loses nothing; the one-time link
// inside is never kept in the table after sending, and retries stop when the link expires.
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const mailer = require('../../../lib/mailer');
const notification = require('../service');
const { fixtures } = require('../../../../tests/fixtures');

const app = createApp();
const f = fixtures('m08account');

let branchId; // the branch new customers choose
const register = (email) =>
  request(app)
    .post('/api/v1/auth/register')
    .send({ fullName: 'Rana Khoury', email, phone: '+961 70 123 456', password: 'Str0ng!Passw0rd', confirmPassword: 'Str0ng!Passw0rd', branchId });
const emailTo = (to) => prisma.emailMessage.findFirst({ where: { recipient: to }, orderBy: { id: 'desc' } });

beforeAll(async () => {
  await f.cleanup();
  branchId = (await f.branch()).id;
});
afterEach(() => {
  jest.restoreAllMocks();
  clock.reset();
});
afterAll(async () => {
  await prisma.emailMessage.deleteMany({ where: { recipient: { endsWith: f.domain } } });
  await f.cleanup();
  await prisma.$disconnect();
});

describe('NOT-05 account emails through the outbox', () => {
  test('with the mail server down, registering still works and the retry job sends the confirmation later', async () => {
    clock.setNow('2027-03-01T10:00:00Z');
    const email = `down${f.domain}`;
    jest.spyOn(mailer, 'send').mockResolvedValue(false);
    await register(email).expect(201);
    expect(await emailTo(email)).toMatchObject({ status: 'WAITING', attempts: 1, subject: 'Confirm your Beyond Borders account' });

    mailer.send.mockRestore();
    const before = mailer.sent.length;
    clock.setNow('2027-03-01T10:11:00Z');
    await notification.sendDue();
    expect(mailer.sent.slice(before).map((m) => m.to)).toContain(email);
    // Other tests' waiting emails may go out in the same run (one-time links go first), so look for this address.
    expect(mailer.sent.slice(before).filter((m) => m.to === email).at(-1).text).toMatch(/\/confirm\?token=/);
    const row = await emailTo(email);
    expect(row.status).toBe('SENT');
    // The link is wiped from the table once sent.
    expect(row.bodyHtml).not.toMatch(/token=/);
    expect(row.bodyText).toBeNull();
  });

  test('a password reset email stops retrying when its link expires, is wiped, and cannot be resent', async () => {
    const customer = await f.customer();
    clock.setNow('2027-03-01T10:00:00Z');
    jest.spyOn(mailer, 'send').mockResolvedValue(false);
    await request(app).post('/api/v1/auth/password/forgot').send({ email: customer.email }).expect(200);
    const queued = await emailTo(customer.email);
    expect(queued.linkExpiresAt).not.toBeNull();
    expect(queued.retryUntil.getTime()).toBe(queued.linkExpiresAt.getTime()); // well before 24 hours
    expect(queued.retryUntil.getTime()).toBeLessThan(new Date('2027-03-02T10:00:00Z').getTime());

    clock.setNow(new Date(queued.linkExpiresAt.getTime() + 60_000));
    await notification.sendDue();
    const failed = await emailTo(customer.email);
    expect(failed.status).toBe('FAILED');
    expect(failed.bodyHtml).not.toMatch(/token=/);
    await expect(notification.resend(failed.id)).rejects.toMatchObject({ status: 409 });
  });

  test('"your password was changed" has no link, so it keeps its body and the normal 24-hour window', async () => {
    const row = await notification.queue({ to: `plain${f.domain}`, subject: 'Your Beyond Borders password was changed', html: '<p>Hello</p>', text: 'Hello' });
    expect(row).toMatchObject({ status: 'SENT', bodyHtml: '<p>Hello</p>', linkExpiresAt: null });
  });
});
