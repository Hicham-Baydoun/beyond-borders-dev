// FR-REP-03: every report exports to PDF and CSV with the same lines and totals as on screen.
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');
const { fileBase } = require('../export');

const app = createApp();
const f = fixtures('m10exp');
const binary = (req) =>
  req.buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });

let asAdmin;
beforeAll(async () => {
  await f.cleanup();
  asAdmin = await f.loggedIn(app, await f.staff('SUPER_ADMIN'));
  const t = await f.trip({ price: 1300 });
  const karim = await f.customer({ fullName: 'Karim "KH" Haddad' });
  const b = await f.booking({ departure: t.departure, customerId: karim.id, status: 'CANCELLED', total: 1300, holdUntil: new Date('2031-01-01T00:00:00Z') });
  await prisma.booking.update({ where: { id: b.id }, data: { cancelledAt: new Date('2031-03-10T10:00:00Z'), cancelReason: 'Flight changed, cannot travel' } });
  await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CARD', amount: 1300, paidOn: new Date('2031-03-02T12:00:00Z'), gatewayTxnId: `pi_${b.reference}` } });
  await prisma.payment.create({ data: { bookingId: b.id, type: 'REFUND', method: 'CARD', amount: 1170, refundStatus: 'COMPLETED', paidOn: new Date('2031-03-10T12:00:00Z') } });
});
afterAll(async () => {
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-REP-03 export', () => {
  test('TC-REP-03-01: Sales_2031-03.pdf has the period, the production date, the lines and the totals', async () => {
    const res = await binary(asAdmin.get('/api/v1/reports/sales?from=2031-03-01&to=2031-03-31&groupBy=month&format=pdf')).expect(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="Sales_2031-03.pdf"');
    const pdf = res.body.toString('latin1');
    for (const t of ['Sales report', 'Period: 2031-03-01 to 2031-03-31', 'Produced on', '2031-03', '$1,300.00', '$1,170.00', 'Total']) expect(pdf).toContain(t);
  });

  test('TC-REP-03-02: the cancellations CSV has a header and one row; the reason with a comma stays in one cell; amounts are plain', async () => {
    const res = await asAdmin.get('/api/v1/reports/cancellations?from=2031-03-01&to=2031-03-31&format=csv').expect(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="Cancellations_2031-03.csv"');
    const text = res.text.replace(/^\uFEFF/, '');
    const lines = text.trim().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe('Booking,Customer,Cancelled on,Reason,Refund,Method,Refund status');
    expect(lines[1]).toMatch(/,"Karim ""KH"" Haddad",2031-03-10,"Flight changed, cannot travel",1170\.00,Card,Completed$/);
    expect(res.text.charCodeAt(0)).toBe(0xfeff);
  });

  test('a period that is not a whole month gets both dates in the file name', () => {
    expect(fileBase('Sales', { from: '2031-03-01', to: '2031-03-15' })).toBe('Sales_2031-03-01_2031-03-15');
    expect(fileBase('Sales', { from: '2031-02-01', to: '2031-02-28' })).toBe('Sales_2031-02');
  });
});
