// The invoice layout head office designs: fields from the database grouped by entity, versions, printing, preview.
const request = require('supertest');
const { STANDARD_INVOICE_LAYOUT } = require('@bb/shared');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');
const { invoiceSelect } = require('../invoiceFields');

const app = createApp();
const f = fixtures('m06layout');

const binary = (req) =>
  req.buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
const PRIVATE = /passport|password|hash|secret|token|mfa|cost|gateway|session/i;

let boss;
let asBoss;
let asRana;
let booking;
let trip;
beforeAll(async () => {
  await f.cleanup();
  boss = await f.staff('SUPER_ADMIN', { fullName: 'Hicham Baydoun' });
  asBoss = await f.loggedIn(app, boss);
  const rana = await f.customer({ fullName: 'Rana Layout' });
  asRana = await f.loggedIn(app, rana);
  trip = await f.trip({ price: 650, departures: [['2027-06-12', '2027-06-16']] });
  booking = await f.booking({ departure: trip.departure, customerId: rana.id, status: 'CONFIRMED', travelers: 2, total: 1300 });
  await prisma.booking.update({ where: { id: booking.id }, data: { confirmedAt: new Date('2027-03-01T10:00:00Z') } });
  await prisma.payment.create({ data: { bookingId: booking.id, type: 'PAYMENT', method: 'CASH', amount: 1300, receiptNo: 'R-LAYOUT', paidOn: new Date('2027-03-01T10:00:00Z') } });
});
afterAll(async () => {
  await prisma.invoiceLayout.deleteMany({ where: { createdById: boss.id } }); // the built-in invoice again for other tests
  await f.cleanup();
  await prisma.$disconnect();
});

const invoiceText = async () => (await binary(asRana.get(`/api/v1/documents/invoice/${booking.reference}`)).expect(200)).body.toString('latin1');
const save = (layout) => asBoss.put('/api/v1/admin/invoice-layout').send({ layout });

describe('the fields, by entity', () => {
  test('each database entity lists its columns; private and internal columns never appear', async () => {
    const { entities, layout, history } = (await asBoss.get('/api/v1/admin/invoice-layout').expect(200)).body;
    const byKey = Object.fromEntries(entities.map((e) => [e.key, e]));
    expect(Object.keys(byKey)).toEqual(expect.arrayContaining(['agency', 'invoice', 'booking', 'customer', 'branch', 'agent', 'package', 'destination', 'departure', 'travelers', 'extras', 'payments', 'priceLines']));
    expect(byKey.customer).toMatchObject({ label: 'Customer', many: false, fromDatabase: true });
    expect(byKey.customer.fields.map((x) => x.key)).toEqual(expect.arrayContaining(['fullName', 'email', 'phone']));
    expect(byKey.customer.fields.find((x) => x.key === 'fullName')).toMatchObject({ label: 'Full name', sample: 'Rana Khoury' });
    expect(byKey.travelers).toMatchObject({ many: true });
    expect(byKey.travelers.sampleRows.map((r) => r.fullName)).toEqual(['Rana Khoury', 'Karim Khoury']);
    expect(byKey.invoice.fromDatabase).toBe(false);
    for (const e of entities) for (const x of e.fields) expect(`${e.key}.${x.key}`).not.toMatch(PRIVATE);
    expect(byKey.departure.fields.map((x) => x.key)).not.toContain('costPerPerson');
    expect(JSON.stringify(invoiceSelect())).not.toMatch(PRIVATE); // never even read from the database
    expect(Array.isArray(history)).toBe(true);
    expect(layout === null || Array.isArray(layout.elements)).toBe(true);
  });

  test('only super admins open the designer', async () => {
    for (const role of ['ADMINISTRATOR', 'AGENT']) {
      const as = await f.loggedIn(app, await f.staff(role));
      await as.get('/api/v1/admin/invoice-layout').expect(403);
      await as.put('/api/v1/admin/invoice-layout').send({ layout: null }).expect(403);
    }
    await asRana.get('/api/v1/admin/invoice-layout').expect(403);
    await request(app).get('/api/v1/admin/invoice-layout').expect(401);
  });
});

describe('saving and printing', () => {
  test('a field that does not exist, or an element outside the page, is refused', async () => {
    const field = (more) => ({ elements: [{ id: 'a', type: 'field', x: 50, y: 50, width: 200, field: 'customer.fullName', ...more }] });
    const unknown = await save(field({ field: 'customer.passwordHash' })).expect(400);
    expect(unknown.body.error).toBe('The field "customer.passwordHash" does not exist. Remove it from the layout.');
    await save(field({ field: 'departure.costPerPerson' })).expect(400);
    await save({ elements: [{ id: 't', type: 'table', x: 50, y: 50, width: 400, entity: 'customer', columns: [{ field: 'fullName' }] }] }).expect(400);
    const outside = await save(field({ x: 500, width: 200 })).expect(400);
    expect(outside.body.details).toBeDefined();
  });

  test('a saved layout prints every invoice at once; "standard layout" goes back to the built-in invoice', async () => {
    const layout = {
      elements: [
        ...STANDARD_INVOICE_LAYOUT.elements,
        { id: 'thanks', type: 'text', x: 50, y: 520, width: 495, text: 'Thank you from the test layout', size: 11, bold: true, align: 'center' },
        { id: 'branch', type: 'field', x: 50, y: 540, width: 495, field: 'branch.name', label: 'Branch:' },
      ],
    };
    const saved = (await save(layout).expect(200)).body;
    expect(saved).toMatchObject({ version: { builtIn: false, createdBy: 'Hicham Baydoun' }, message: 'Layout saved. Every invoice prints with it from now on.' });
    let pdf = await invoiceText();
    for (const t of ['Thank you from the test layout', `INV-${booking.reference}`, 'Rana Layout', 'R-LAYOUT', '$1,300.00']) expect(pdf).toContain(`(${t})`);
    expect(pdf).not.toContain('(Branch:'); // an online booking has no branch: neither the label nor the value prints
    const audit = await prisma.auditLogEntry.findFirst({ where: { action: 'invoice_layout.changed', entityId: String(saved.version.id) } });
    expect(audit.actorName).toBe('Hicham Baydoun');

    const back = (await save(null).expect(200)).body;
    expect(back.version.builtIn).toBe(true);
    pdf = await invoiceText();
    expect(pdf).not.toContain('Thank you from the test layout');
    expect(pdf).toContain('(Invoice number)');
    const { history, layout: inUse, lastDesigned } = (await asBoss.get('/api/v1/admin/invoice-layout').expect(200)).body;
    expect(history.slice(0, 2).map((v) => v.builtIn)).toEqual([true, false]);
    expect(inUse).toBeNull();
    expect(lastDesigned.elements.some((e) => e.id === 'thanks')).toBe(true); // still there to edit and save again
  });

  test('a long table continues on a new page with its header, and what is below it moves down', async () => {
    const many = await f.booking({ departure: trip.departure, customerId: booking.customerId, status: 'CONFIRMED', travelers: 60, total: 39000 });
    await prisma.booking.update({ where: { id: many.id }, data: { confirmedAt: new Date('2027-03-01T10:00:00Z') } });
    await save({
      elements: [
        { id: 'h', type: 'text', x: 50, y: 40, width: 300, text: 'Long list', size: 14 },
        { id: 't', type: 'table', x: 50, y: 600, width: 495, entity: 'travelers', size: 10, columns: [{ field: 'fullName', label: 'Traveler name', weight: 3 }, { field: 'price', label: 'Price', weight: 1, align: 'right' }] },
        { id: 'end', type: 'text', x: 50, y: 660, width: 300, text: 'End of the invoice', size: 10 },
      ],
    }).expect(200);
    const pdf = (await binary(asBoss.get(`/api/v1/documents/invoice/${many.reference}`)).expect(200)).body.toString('latin1');
    const pages = Number(pdf.match(/\/Type \/Pages .*\/Count (\d+)/)[1]);
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(pdf.split('(Traveler name)').length - 1).toBe(pages); // the header on every page of the table
    expect(pdf.split('(Traveler 60)').length - 1).toBe(1);
    expect(pdf.split('(End of the invoice)').length - 1).toBe(1);
    // The closing text comes after the last row, not on top of the table.
    expect(pdf.indexOf('(End of the invoice)')).toBeGreaterThan(pdf.indexOf('(Traveler 60)'));
    await save(null).expect(200);
  });
});

describe('preview', () => {
  test('the sample booking, or a real one, printed with the layout being designed', async () => {
    const layout = { elements: [{ id: 'c', type: 'field', x: 50, y: 50, width: 300, field: 'customer.fullName', label: 'Customer:' }, { id: 'r', type: 'field', x: 50, y: 70, width: 300, field: 'booking.reference' }] };
    await asBoss.get('/api/v1/admin/invoice-layout/preview').expect(404); // nothing kept yet
    await asBoss.post('/api/v1/admin/invoice-layout/preview').send({ layout }).expect(204);
    let res = await binary(asBoss.get('/api/v1/admin/invoice-layout/preview')).expect(200);
    expect(res.headers['content-disposition']).toBe('inline; filename="Invoice_preview.pdf"');
    expect(res.body.toString('latin1')).toContain('(Customer: Rana Khoury)');

    await asBoss.post('/api/v1/admin/invoice-layout/preview').send({ layout, reference: booking.reference }).expect(204);
    res = await binary(asBoss.get('/api/v1/admin/invoice-layout/preview')).expect(200);
    expect(res.body.toString('latin1')).toContain(`(${booking.reference})`);

    await asBoss.post('/api/v1/admin/invoice-layout/preview').send({ layout, reference: 'ZZZZZZ' }).expect(404);
    await asBoss.post('/api/v1/admin/invoice-layout/preview').send({ layout: { elements: [{ id: 'x', type: 'field', x: 1, y: 1, width: 50, field: 'nope.nothing' }] } }).expect(400);
  });
});
