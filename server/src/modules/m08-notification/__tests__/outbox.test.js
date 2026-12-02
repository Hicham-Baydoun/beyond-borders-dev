// FR-NOT-01..04: confirmation with invoice and itinerary, receipts, cancellation and refund notices, new documents,
// the 3-day reminder, all through the outbox (retry every 10 minutes for 24 hours, then FAILED and "Resend").
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const clock = require('../../../lib/clock');
const mailer = require('../../../lib/mailer');
const { Events, emit } = require('../../../lib/eventBus');
const { fixtures } = require('../../../../tests/fixtures');
const notification = require('../service');

const app = createApp();
const f = fixtures('m08mail');

const mailsTo = (to) => mailer.sent.filter((m) => m.to === to);
async function waitFor(fn, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out waiting');
    await new Promise((r) => setTimeout(r, 50));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 400)); // for "nothing was sent" checks

let trip;
let rana;
let nour;
beforeAll(async () => {
  await f.cleanup();
  await prisma.emailMessage.deleteMany({ where: { recipient: { endsWith: f.domain } } });
  trip = await f.trip({ price: 890, departures: [['2027-06-12', '2027-06-16']] });
  rana = await f.customer({ fullName: 'Rana Khoury' });
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh' });
});
afterEach(() => {
  clock.reset();
  jest.restoreAllMocks();
});
afterAll(async () => {
  await settle();
  await prisma.emailMessage.deleteMany({ where: { recipient: { endsWith: f.domain } } });
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-NOT-01 and FR-NOT-02 on payment', () => {
  test('TC-NOT-01-02 / TC-NOT-02-01: an office payment sends the confirmation with both PDFs, and a receipt', async () => {
    clock.setNow('2027-03-01T09:00:00Z');
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, total: 890, holdUntil: new Date('2027-03-02T09:00:00Z') });
    const asNour = await f.loggedIn(app, nour);
    await asNour.post('/api/v1/payments/office').send({ reference: b.reference, amount: '890', method: 'CASH', paidOn: '2027-03-01', receiptNo: 'R-2027-0154' }).expect(201);

    const confirmation = await waitFor(() => mailsTo(rana.email).find((m) => m.subject === `Your Beyond Borders booking ${b.reference} is confirmed.`));
    expect(confirmation.attachments.map((a) => a.filename)).toEqual([`Invoice_${b.reference}.pdf`, `Itinerary_${b.reference}.pdf`]);
    expect(confirmation.text).toMatch(/Travelers: Traveler 1/);
    expect(confirmation.text).toContain(`/bookings/${b.reference}`);
    const receipt = await waitFor(() => mailsTo(rana.email).find((m) => m.subject === `Payment receipt for booking ${b.reference}`));
    expect(receipt.text).toMatch(/We received \$890\.00 by cash/);
    expect(receipt.text).toContain('R-2027-0154');
    const row = await prisma.emailMessage.findFirst({ where: { subject: confirmation.subject } });
    expect(row).toMatchObject({ status: 'SENT', attempts: 1 });
  });

  test('the same event twice sends one email (dedupe key)', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED', total: 890, holdUntil: new Date('2027-01-01T00:00:00Z') });
    const p = await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: 890, receiptNo: 'R-DUP' } });
    emit(Events.PAYMENT_RECEIVED, { bookingId: b.id, reference: b.reference, paymentId: p.id });
    emit(Events.PAYMENT_RECEIVED, { bookingId: b.id, reference: b.reference, paymentId: p.id });
    await waitFor(() => mailsTo(rana.email).some((m) => m.text.includes('R-DUP')));
    await settle();
    expect(mailsTo(rana.email).filter((m) => m.text.includes('R-DUP'))).toHaveLength(1);
  });
});

describe('FR-NOT-01 outbox: retries and Resend (Table 27)', () => {
  test('TC-NOT-01-03: with the mail server down the email waits (attempt 1), and is sent 10 minutes later', async () => {
    clock.setNow('2027-03-01T10:00:00Z');
    jest.spyOn(mailer, 'send').mockResolvedValue(false);
    const row = await notification.queue({ to: rana.email, subject: 'Outbox retry test', html: '<p>Hello</p>', dedupeKey: `test:${Date.now()}` });
    expect(row).toMatchObject({ status: 'WAITING', attempts: 1, lastError: 'The mail server did not accept the message.' });
    jest.restoreAllMocks();

    clock.setNow('2027-03-01T10:05:00Z');
    await notification.sendDue();
    expect((await prisma.emailMessage.findUnique({ where: { id: row.id } })).status).toBe('WAITING'); // not due yet
    clock.setNow('2027-03-01T10:11:00Z');
    await notification.sendDue();
    expect(await prisma.emailMessage.findUnique({ where: { id: row.id } })).toMatchObject({ status: 'SENT', attempts: 2 });
  });

  test('after 24 hours of failures the email is FAILED; an admin sees it and Resend sends it', async () => {
    clock.setNow('2027-03-01T10:00:00Z');
    jest.spyOn(mailer, 'send').mockResolvedValue(false);
    const row = await notification.queue({ to: rana.email, subject: 'Outbox give-up test', html: '<p>Hello</p>', dedupeKey: `test:${Date.now()}:2` });
    clock.setNow('2027-03-02T10:01:00Z');
    await notification.sendDue();
    expect((await prisma.emailMessage.findUnique({ where: { id: row.id } })).status).toBe('FAILED');
    jest.restoreAllMocks();

    const admin = await f.staff('SUPER_ADMIN');
    const asAdmin = await f.loggedIn(app, admin);
    const list = await asAdmin.get('/api/v1/admin/emails?status=FAILED').expect(200);
    expect(list.body.emails.map((e) => e.id)).toContain(row.id);
    const res = await asAdmin.post(`/api/v1/admin/emails/${row.id}/resend`).expect(200);
    expect(res.body.email.status).toBe('SENT');
    await asAdmin.post(`/api/v1/admin/emails/${row.id}/resend`).expect(409);
    await (await f.loggedIn(app, nour)).get('/api/v1/admin/emails').expect(403);
    // The outbox holds every branch's customers' emails: head office only.
    const asBranchAdmin = await f.loggedIn(app, await f.staff('ADMINISTRATOR'));
    await asBranchAdmin.get('/api/v1/admin/emails').expect(403);
    await asBranchAdmin.post(`/api/v1/admin/emails/${row.id}/resend`).expect(403);
  });
});

describe('FR-NOT-02 cancellation and refund notices', () => {
  test('TC-NOT-02-02: the cancellation email states the refund, and a second email says it was processed', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED', total: 890, holdUntil: new Date('2027-01-01T00:00:00Z') });
    await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: 890, receiptNo: 'R-CXL' } });
    clock.setNow('2027-03-01T09:00:00Z');
    const asNour = await f.loggedIn(app, nour);
    const cancel = await asNour.post(`/api/v1/bookings/${b.reference}/cancel`).send({ reason: 'Change of plans' }).expect(200);
    const notice = await waitFor(() => mailsTo(rana.email).find((m) => m.subject === `Your booking ${b.reference} has been cancelled.`));
    expect(notice.text).toMatch(/refund of \$801\.00, paid in cash at the agency/);
    expect(notice.text).toContain('Reason: Change of plans.');

    await asNour.post(`/api/v1/payments/refunds/${cancel.body.refund.id}/complete`).send({ paidOn: '2027-03-01', receiptNo: 'RF-1' }).expect(200);
    await waitFor(() => mailsTo(rana.email).find((m) => m.subject === 'Your refund of $801.00 has been processed.'));
  });
});

describe('FR-NOT-03 new travel documents', () => {
  test('TC-NOT-03-01/02: an attached e-ticket sends a link and no attachment; a refused file sends nothing', async () => {
    const b = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED', total: 890, holdUntil: new Date('2027-01-01T00:00:00Z') });
    const asNour = await f.loggedIn(app, nour);
    await asNour.post('/api/v1/documents').field('reference', b.reference).field('docType', 'E_TICKET').attach('file', Buffer.from('%PDF-1.4\n%%EOF\n'), 'ticket.pdf').expect(201);
    const mail = await waitFor(() => mailsTo(rana.email).find((m) => m.subject === `New travel documents for booking ${b.reference}`));
    expect(mail.attachments).toBeUndefined();
    expect(mail.text).toMatch(/A new e-ticket was added/);
    expect(mail.text).toContain(`/bookings/${b.reference}`);

    const before = mailsTo(rana.email).length;
    await asNour.post('/api/v1/documents').field('reference', b.reference).field('docType', 'OTHER').attach('file', Buffer.from('MZ not a pdf'), 'setup.pdf').expect(400);
    await settle();
    expect(mailsTo(rana.email)).toHaveLength(before);
  });
});

describe('OPS-02 test addresses on the live site', () => {
  const env = require('../../../config/env');
  const inProduction = async (fn) => {
    const before = env.NODE_ENV;
    env.NODE_ENV = 'production';
    try {
      return await fn();
    } finally {
      env.NODE_ENV = before;
    }
  };
  const budget = async () => (await prisma.mailBudget.aggregate({ _sum: { reserved: true } }))._sum.reserved ?? 0;

  test('in production an email to a .test address is recorded as handled, never given to the mailer, and not counted', async () => {
    const send = jest.spyOn(mailer, 'send');
    const reservedBefore = await budget();
    const row = await inProduction(() => notification.queue({ to: rana.email, subject: 'OPS-02 test address', html: '<p>Hello</p>', dedupeKey: `ops02:${Date.now()}` }));
    expect(row).toMatchObject({ status: 'SENT', lastError: 'not sent: test address' });
    expect(send).not.toHaveBeenCalled();
    expect(mailsTo(rana.email).filter((m) => m.subject === 'OPS-02 test address')).toHaveLength(0);
    expect(await budget()).toBe(reservedBefore);
  });

  test('in production a real address is still sent and counted; outside production a .test address is still sent (to memory here)', async () => {
    const send = jest.spyOn(mailer, 'send');
    const reservedBefore = await budget();
    const real = await inProduction(() => notification.queue({ to: 'someone@gmail.com', subject: 'OPS-02 real', html: '<p>Hi</p>', dedupeKey: `ops02:${Date.now()}:real` }));
    expect(real.status).toBe('SENT');
    expect(send).toHaveBeenCalledTimes(1);
    expect(await budget()).toBe(reservedBefore + 1);
    await prisma.emailMessage.delete({ where: { id: real.id } });

    await notification.queue({ to: rana.email, subject: 'OPS-02 development', html: '<p>Hi</p>', dedupeKey: `ops02:${Date.now()}:dev` });
    expect(mailsTo(rana.email).some((m) => m.subject === 'OPS-02 development')).toBe(true);
  });
});

describe('FR-NOT-04 reminder 3 days before departure', () => {
  test('TC-NOT-04-01/02: nothing on Jun. 8; on Jun. 9 confirmed bookings get one reminder, once; others none', async () => {
    const t = await f.trip({ name: 'Reminder', departures: [['2027-06-12', '2027-06-16']] });
    const karim = await f.customer({ fullName: 'Karim Haddad' });
    await f.booking({ departure: t.departure, customerId: karim.id, status: 'CONFIRMED', holdUntil: new Date('2027-01-01T00:00:00Z') });
    for (const status of ['PENDING', 'CANCELLED', 'EXPIRED']) {
      const other = await f.customer({ fullName: `Other ${status}` });
      await f.booking({ departure: t.departure, customerId: other.id, status, holdUntil: new Date('2027-06-20T00:00:00Z') });
    }
    const reminders = () => mailer.sent.filter((m) => m.subject === 'Your trip to Reminder (m08mail) starts in 3 days');

    clock.setNow('2027-06-08T06:00:00Z'); // 09:00 in Beirut
    await notification.sendDepartureReminders();
    expect(reminders()).toHaveLength(0);
    clock.setNow('2027-06-09T05:00:00Z'); // 08:00 in Beirut
    await notification.sendDepartureReminders();
    await notification.sendDepartureReminders();
    expect(reminders().map((m) => m.to)).toEqual([karim.email]);
    expect(reminders()[0].text).toMatch(/leaves on Sat, Jun 12, 2027/);
  });
});
