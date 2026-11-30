// FR-PAY-05 invoice and itinerary PDFs, FR-DOC-01 agents attach supplier documents, FR-DOC-02 downloads.
const crypto = require('node:crypto');
const request = require('supertest');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');
const { fileKind } = require('../service');

const app = createApp();
const f = fixtures('m06docs');

const PDF = Buffer.from('%PDF-1.4\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 1)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 2)]);
const EXE = Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200, 3)]);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
// supertest buffers binary bodies when asked to.
const binary = (req) => req.buffer(true).parse((res, cb) => {
  const chunks = [];
  res.on('data', (c) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
});

let trip;
let rana;
let karim;
let nour;
let asNour;
let asRana;
let confirmed;
let pending;

beforeAll(async () => {
  await f.cleanup();
  trip = await f.trip({ price: 650, departures: [['2027-06-12', '2027-06-16']] });
  rana = await f.customer({ fullName: 'Rana Khoury' });
  karim = await f.customer({ fullName: 'Karim Haddad' });
  nour = await f.staff('AGENT', { fullName: 'Nour Saleh' });
  asNour = await f.loggedIn(app, nour);
  asRana = await f.loggedIn(app, rana);
  confirmed = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED', travelers: 2, total: 1300, holdUntil: new Date('2027-01-01T00:00:00Z') });
  await prisma.booking.update({ where: { id: confirmed.id }, data: { confirmedAt: new Date('2027-03-01T10:00:00Z') } });
  await prisma.traveler.updateMany({ where: { bookingId: confirmed.id, fullName: 'Traveler 1' }, data: { fullName: 'Rana Khoury' } });
  await prisma.traveler.updateMany({ where: { bookingId: confirmed.id, fullName: 'Traveler 2' }, data: { fullName: 'Jad Khoury' } });
  await prisma.payment.create({ data: { bookingId: confirmed.id, type: 'PAYMENT', method: 'CARD', amount: 1300, gatewayTxnId: `pi_${confirmed.reference}`, paidOn: new Date('2027-03-01T10:00:00Z') } });
  pending = await f.booking({ departure: trip.departure, customerId: rana.id, holdUntil: new Date(Date.now() + 3_600_000) });
});
afterAll(async () => {
  await prisma.travelDocument.deleteMany({ where: { booking: { customer: { email: { endsWith: f.domain } } } } });
  await f.cleanup();
  await prisma.$disconnect();
});

describe('FR-PAY-05 invoice and itinerary', () => {
  test('TC-PAY-05-01: the invoice shows the reference, travelers, trip, $650.00 x 2 = $1,300.00, the card payment and a $0.00 balance', async () => {
    const res = await binary(asRana.get(`/api/v1/documents/invoice/${confirmed.reference}`)).expect(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toBe(`attachment; filename="Invoice_${confirmed.reference}.pdf"`);
    const pdf = res.body.toString('latin1');
    expect(pdf.startsWith('%PDF-1.4')).toBe(true);
    for (const text of [confirmed.reference, 'Rana Khoury, Jad Khoury', '$650.00 x 2', '$1,300.00', `pi_${confirmed.reference}`, 'Balance', '$0.00', 'Beyond Borders Travel']) {
      expect(pdf).toContain(text);
    }
  });

  test('the itinerary lists every day from departure to return, and the agency contacts', async () => {
    const res = await binary(asRana.get(`/api/v1/documents/itinerary/${confirmed.reference}`)).expect(200);
    const pdf = res.body.toString('latin1');
    for (const text of ['Day 1', 'Day 5', 'Sat, Jun 12, 2027', 'Wed, Jun 16, 2027', 'Flights, hotel']) expect(pdf).toContain(text);
    expect(pdf).not.toContain('Day 6');
  });

  test('TC-PAY-05-02 / TC-DOC-02-02: a pending booking has no invoice (404) and no itinerary yet (409)', async () => {
    expect((await asRana.get(`/api/v1/documents/invoice/${pending.reference}`).expect(404)).body.error).toBe('The invoice is created when the booking is confirmed.');
    expect((await asRana.get(`/api/v1/documents/itinerary/${pending.reference}`).expect(409)).body.error).toBe('Your documents will be available here after payment.');
  });

  test("another customer's invoice is 404; without a session 401; staff can open it", async () => {
    await (await f.loggedIn(app, karim)).get(`/api/v1/documents/invoice/${confirmed.reference}`).expect(404);
    await request(app).get(`/api/v1/documents/invoice/${confirmed.reference}`).expect(401);
    await asNour.get(`/api/v1/documents/invoice/${confirmed.reference}`).expect(200);
  });
});

describe('FR-DOC-01 agents attach supplier documents', () => {
  const attach = (as, buffer, name, docType = 'E_TICKET', reference = confirmed.reference) =>
    as.post('/api/v1/documents').field('reference', reference).field('docType', docType).attach('file', buffer, name);

  test('TC-DOC-01-01/02: a PDF e-ticket, a JPG voucher and a PNG are accepted and listed with type, uploader and date', async () => {
    const pdf = await attach(asNour, PDF, 'TK_eticket_KhouryR.pdf').expect(201);
    expect(pdf.body.document).toMatchObject({ docType: 'E_TICKET', typeLabel: 'E-ticket', originalName: 'TK_eticket_KhouryR.pdf', uploadedBy: 'Nour Saleh', mimeType: 'application/pdf' });
    await attach(asNour, JPG, 'voucher.jpg', 'HOTEL_VOUCHER').expect(201);
    await attach(asNour, PNG, 'transfer.png', 'TRANSFER_VOUCHER').expect(201);
    const page = await asRana.get(`/api/v1/bookings/${confirmed.reference}`).expect(200);
    expect(page.body.booking.documentsReady).toBe(true);
    expect(page.body.booking.documents.map((d) => d.typeLabel)).toEqual(['E-ticket', 'Hotel voucher', 'Transfer voucher']);
  });

  test('TC-DOC-01-03: a .docx and an .exe renamed to ticket.pdf are refused from their content', async () => {
    const docx = Buffer.concat([Buffer.from('PK\x03\x04'), Buffer.alloc(100, 4)]);
    expect((await attach(asNour, docx, 'notes.docx').expect(400)).body.error).toBe('Only PDF, JPG and PNG files can be attached.');
    await attach(asNour, EXE, 'ticket.pdf').expect(400);
    expect(fileKind(EXE)).toBeNull();
  });

  test('TC-DOC-01-04: a customer cannot attach (403); a missing type or file is refused', async () => {
    await attach(asRana, PDF, 'mine.pdf').expect(403);
    await asNour.post('/api/v1/documents').field('reference', confirmed.reference).attach('file', PDF, 'x.pdf').expect(400);
    await asNour.post('/api/v1/documents').field('reference', confirmed.reference).field('docType', 'OTHER').expect(400);
  });
});

describe('FR-DOC-02 downloads', () => {
  test('TC-DOC-02-01: the customer downloads the e-ticket and gets exactly the uploaded bytes', async () => {
    const up = await asNour.post('/api/v1/documents').field('reference', confirmed.reference).field('docType', 'E_TICKET').attach('file', PDF, 'eticket.pdf').expect(201);
    const res = await binary(asRana.get(up.body.document.url)).expect(200);
    expect(sha(res.body)).toBe(sha(PDF));
    expect(res.headers['content-disposition']).toBe('attachment; filename="eticket.pdf"');
  });

  test('TC-DOC-02-02/03: pending booking documents wait for payment (409); other customers 404; no session 401', async () => {
    const up = await asNour.post('/api/v1/documents').field('reference', pending.reference).field('docType', 'OTHER').attach('file', PDF, 'early.pdf').expect(201);
    await asRana.get(up.body.document.url).expect(409);
    await asNour.get(up.body.document.url).expect(200); // staff can always open it
    await (await f.loggedIn(app, karim)).get(up.body.document.url).expect(404);
    await request(app).get(up.body.document.url).expect(401);
    await asRana.get('/api/v1/documents/99999999/download').expect(404);
  });
});
