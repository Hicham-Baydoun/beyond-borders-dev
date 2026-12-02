// Invoice forms: head office designs forms with fields from the database (grouped by entity) and assigns one to each
// branch; the branch's invoices print with it, everything else with the default form or the built-in invoice.
const request = require('supertest');
const { STANDARD_INVOICE_LAYOUT } = require('@bb/shared');
const { createApp } = require('../../../app');
const prisma = require('../../../lib/prisma');
const { fixtures } = require('../../../../tests/fixtures');
const { invoiceSelect } = require('../invoiceFields');

const app = createApp();
const f = fixtures('m06forms');

const binary = (req) =>
  req.buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
const PRIVATE = /passport|password|hash|secret|token|mfa|cost|gateway|session/i;
const name = (n) => `${n} ${f.label}`;
const marked = (mark) => ({
  elements: [
    { id: 'mark', type: 'text', x: 50, y: 40, width: 495, text: mark, size: 14, bold: true },
    { id: 'ref', type: 'field', x: 50, y: 70, width: 300, field: 'booking.reference', label: 'Booking' },
    { id: 'branch', type: 'field', x: 50, y: 90, width: 300, field: 'branch.name', label: 'Branch:' },
  ],
});

let boss;
let asBoss;
let hamra;
let tripoli;
let rana; // Hamra customer
let trip;
beforeAll(async () => {
  await f.cleanup();
  boss = await f.staff('SUPER_ADMIN', { fullName: 'Hicham Baydoun' });
  asBoss = await f.loggedIn(app, boss);
  hamra = await f.branch(`Hamra ${f.label}`);
  tripoli = await f.branch(`Tripoli ${f.label}`);
  rana = await f.customer({ fullName: 'Rana Forms', branchId: hamra.id });
  trip = await f.trip({ price: 650, departures: [['2027-06-12', '2027-06-16']] });
});
afterAll(async () => {
  await prisma.invoiceForm.deleteMany({ where: { name: { endsWith: f.label } } }); // the built-in invoice again for other tests
  await f.cleanup();
  await prisma.$disconnect();
});

async function confirmed({ customerId = rana.id, branchId = null, travelers = 1 } = {}) {
  const b = await f.booking({ departure: trip.departure, customerId, status: 'CONFIRMED', travelers, total: 650 * travelers });
  return prisma.booking.update({ where: { id: b.id }, data: { confirmedAt: new Date('2027-03-01T10:00:00Z'), branchId } });
}
const invoiceText = async (as, b) => (await binary(as.get(`/api/v1/documents/invoice/${b.reference}`)).expect(200)).body.toString('latin1');
const create = (n, layout) => asBoss.post('/api/v1/admin/invoice-forms').send({ name: name(n), layout });

describe('the fields, by entity', () => {
  test('each database entity lists its columns; private and internal columns never appear', async () => {
    const { entities } = (await asBoss.get('/api/v1/admin/invoice-forms/fields').expect(200)).body;
    const byKey = Object.fromEntries(entities.map((e) => [e.key, e]));
    expect(Object.keys(byKey)).toEqual(expect.arrayContaining(['agency', 'invoice', 'booking', 'customer', 'branch', 'agent', 'package', 'destination', 'departure', 'travelers', 'extras', 'payments', 'priceLines']));
    expect(byKey.customer).toMatchObject({ label: 'Customer', many: false, fromDatabase: true });
    expect(byKey.customer.fields.find((x) => x.key === 'fullName')).toMatchObject({ label: 'Full name', sample: 'Rana Khoury' });
    expect(byKey.travelers.sampleRows.map((r) => r.fullName)).toEqual(['Rana Khoury', 'Karim Khoury']);
    expect(byKey.invoice.fromDatabase).toBe(false);
    for (const e of entities) for (const x of e.fields) expect(`${e.key}.${x.key}`).not.toMatch(PRIVATE);
    expect(byKey.departure.fields.map((x) => x.key)).not.toContain('costPerPerson');
    expect(JSON.stringify(invoiceSelect())).not.toMatch(PRIVATE); // never even read from the database
  });

  test('only super admins design and assign forms', async () => {
    for (const role of ['ADMINISTRATOR', 'AGENT']) {
      const as = await f.loggedIn(app, await f.staff(role, { branchId: hamra.id }));
      await as.get('/api/v1/admin/invoice-forms').expect(403);
      await as.get('/api/v1/admin/invoice-forms/fields').expect(403);
      await as.post('/api/v1/admin/invoice-forms').send({ name: 'Mine', layout: marked('X') }).expect(403);
      await as.put(`/api/v1/admin/invoice-forms/branches/${hamra.id}`).send({ formId: null }).expect(403);
      await as.put('/api/v1/admin/invoice-forms/default').send({ formId: null }).expect(403);
    }
    await (await f.loggedIn(app, rana)).get('/api/v1/admin/invoice-forms').expect(403);
    await request(app).get('/api/v1/admin/invoice-forms').expect(401);
  });
});

describe('saving forms', () => {
  test('a field that does not exist, an element outside the page, no name or a taken name is refused', async () => {
    const field = (more) => ({ elements: [{ id: 'a', type: 'field', x: 50, y: 50, width: 200, field: 'customer.fullName', ...more }] });
    const unknown = await create('Bad', field({ field: 'customer.passwordHash' })).expect(400);
    expect(unknown.body.error).toBe('The field "customer.passwordHash" does not exist. Remove it from the layout.');
    await create('Bad', field({ field: 'departure.costPerPerson' })).expect(400);
    await create('Bad', { elements: [{ id: 't', type: 'table', x: 50, y: 50, width: 400, entity: 'customer', columns: [{ field: 'fullName' }] }] }).expect(400);
    await create('Bad', field({ x: 500, width: 200 })).expect(400);
    // Too narrow for even one letter at 36 pt: it could never print.
    const narrow = await create('Bad', field({ width: 10, size: 36 })).expect(400);
    expect(narrow.body.details.layout).toEqual(['At 36 pt a letter needs 21 points: make this element wider or its font smaller.']);
    await create('Narrow but fits', field({ width: 21, size: 36 })).expect(201);
    await asBoss.post('/api/v1/admin/invoice-forms').send({ name: ' ', layout: field({}) }).expect(400);
    await create('Taken', field({})).expect(201);
    expect((await create('Taken', field({})).expect(409)).body.error).toBe('A form with this name already exists. Choose another name.');
  });

  test('a form is opened, renamed and changed; the audit log keeps who did it', async () => {
    const { form } = (await create('Editable', marked('FIRST')).expect(201)).body;
    expect(form).toMatchObject({ name: name('Editable'), isDefault: false, branchIds: [], updatedBy: 'Hicham Baydoun' });
    expect((await asBoss.get(`/api/v1/admin/invoice-forms/${form.id}`).expect(200)).body.form.layout.elements).toHaveLength(3);
    const changed = (await asBoss.patch(`/api/v1/admin/invoice-forms/${form.id}`).send({ name: name('Edited'), layout: marked('SECOND') }).expect(200)).body.form;
    expect(changed.name).toBe(name('Edited'));
    expect(changed.layout.elements[0].text).toBe('SECOND');
    await asBoss.patch(`/api/v1/admin/invoice-forms/${form.id}`).send({}).expect(400);
    await asBoss.get('/api/v1/admin/invoice-forms/999999').expect(404);
    const audit = await prisma.auditLogEntry.findMany({ where: { action: 'invoice_form.changed', entityId: String(form.id) }, orderBy: { id: 'asc' } });
    expect(audit.map((a) => a.details.change)).toEqual(['created', 'changed']);
    expect(audit[0].actorName).toBe('Hicham Baydoun');
  });
});

describe('which form a branch prints with', () => {
  test("a branch's bookings, and its customers' online bookings, print with its form; others with the default, or the standard invoice", async () => {
    const atHamra = await confirmed({ branchId: hamra.id });
    const ranaOnline = await confirmed(); // online, Rana is Hamra's
    const atTripoli = await confirmed({ branchId: tripoli.id });
    const nobody = await f.customer({ fullName: 'No Branch Forms', branchId: null });
    const nobodyOnline = await confirmed({ customerId: nobody.id });

    const hamraForm = (await create('Hamra form', marked('HAMRA FORM')).expect(201)).body.form;
    const defaultForm = (await create('Default form', marked('DEFAULT FORM')).expect(201)).body.form;
    // Saved but not assigned, and no default form: the standard invoice still prints.
    expect(await invoiceText(asBoss, atHamra)).toContain('(Invoice number)');

    await asBoss.put(`/api/v1/admin/invoice-forms/branches/${hamra.id}`).send({ formId: hamraForm.id }).expect(200);
    const asHamraAgent = await f.loggedIn(app, await f.staff('AGENT', { branchId: hamra.id }));
    const hamraPdf = await invoiceText(asHamraAgent, atHamra); // the branch's own staff get its form
    expect(hamraPdf).toContain('(HAMRA FORM)');
    expect(hamraPdf).toContain('(Branch: Hamra '); // the branch name (its brackets are escaped in the PDF)
    expect(await invoiceText(await f.loggedIn(app, rana), ranaOnline)).toContain('(HAMRA FORM)');
    const tripoliPdf = await invoiceText(asBoss, atTripoli);
    expect(tripoliPdf).toContain('(Invoice number)'); // no form for Tripoli and no default yet
    expect(tripoliPdf).not.toContain('FORM)');

    await asBoss.put('/api/v1/admin/invoice-forms/default').send({ formId: defaultForm.id }).expect(200);
    expect(await invoiceText(asBoss, atTripoli)).toContain('(DEFAULT FORM)');
    expect(await invoiceText(asBoss, nobodyOnline)).toContain('(DEFAULT FORM)');
    expect(await invoiceText(asBoss, atHamra)).toContain('(HAMRA FORM)');

    const overview = (await asBoss.get('/api/v1/admin/invoice-forms').expect(200)).body;
    expect(overview.branches.find((b) => b.id === hamra.id).formId).toBe(hamraForm.id);
    expect(overview.branches.find((b) => b.id === tripoli.id).formId).toBeNull();
    expect(overview.forms.find((x) => x.id === hamraForm.id)).toMatchObject({ branchIds: [hamra.id], isDefault: false });
    expect(overview.forms.filter((x) => x.isDefault).map((x) => x.id)).toEqual([defaultForm.id]);

    // One default at most: choosing another switches the old one off.
    await asBoss.put('/api/v1/admin/invoice-forms/default').send({ formId: hamraForm.id }).expect(200);
    expect((await prisma.invoiceForm.findMany({ where: { isDefault: true } })).map((x) => x.id)).toEqual([hamraForm.id]);
    await asBoss.put('/api/v1/admin/invoice-forms/default').send({ formId: defaultForm.id }).expect(200);

    // A branch back to "default", then the Hamra form deleted: Hamra prints with the default form.
    await asBoss.put(`/api/v1/admin/invoice-forms/branches/${hamra.id}`).send({ formId: null }).expect(200);
    expect(await invoiceText(asBoss, atHamra)).toContain('(DEFAULT FORM)');
    await asBoss.put(`/api/v1/admin/invoice-forms/branches/${hamra.id}`).send({ formId: hamraForm.id }).expect(200);
    await asBoss.delete(`/api/v1/admin/invoice-forms/${hamraForm.id}`).expect(200);
    expect(await invoiceText(asBoss, atHamra)).toContain('(DEFAULT FORM)');

    // No default form: the standard invoice again.
    await asBoss.put('/api/v1/admin/invoice-forms/default').send({ formId: null }).expect(200);
    expect(await invoiceText(asBoss, atTripoli)).toContain('(Invoice number)');

    await asBoss.put('/api/v1/admin/invoice-forms/branches/999999').send({ formId: defaultForm.id }).expect(404);
    await asBoss.put(`/api/v1/admin/invoice-forms/branches/${tripoli.id}`).send({ formId: 999999 }).expect(404);
    await asBoss.delete(`/api/v1/admin/invoice-forms/${defaultForm.id}`).expect(200);
  });

  test('a long table continues on a new page with its header, and what is below it moves down', async () => {
    const many = await confirmed({ branchId: tripoli.id, travelers: 60 });
    const { form } = (
      await create('Long list', {
        elements: [
          { id: 'h', type: 'text', x: 50, y: 40, width: 300, text: 'Long list', size: 14 },
          { id: 't', type: 'table', x: 50, y: 600, width: 495, entity: 'travelers', size: 10, columns: [{ field: 'fullName', label: 'Traveler name', weight: 3 }, { field: 'price', label: 'Price', weight: 1, align: 'right' }] },
          { id: 'end', type: 'text', x: 50, y: 660, width: 300, text: 'End of the invoice', size: 10 },
        ],
      }).expect(201)
    ).body;
    await asBoss.put(`/api/v1/admin/invoice-forms/branches/${tripoli.id}`).send({ formId: form.id }).expect(200);
    const pdf = await invoiceText(asBoss, many);
    const pages = Number(pdf.match(/\/Type \/Pages .*\/Count (\d+)/)[1]);
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(pdf.split('(Traveler name)').length - 1).toBe(pages); // the header on every page of the table
    expect(pdf.split('(Traveler 60)').length - 1).toBe(1);
    expect(pdf.split('(End of the invoice)').length - 1).toBe(1);
    expect(pdf.indexOf('(End of the invoice)')).toBeGreaterThan(pdf.indexOf('(Traveler 60)')); // after the last row
    await asBoss.delete(`/api/v1/admin/invoice-forms/${form.id}`).expect(200);
  });

  test('the standard layout to start from is a valid form, with the price lines and totals of the booking', async () => {
    const { form } = (await create('Standard copy', STANDARD_INVOICE_LAYOUT).expect(201)).body;
    expect(form.layout.elements.length).toBe(STANDARD_INVOICE_LAYOUT.elements.length);
    const b = await confirmed({ branchId: tripoli.id, travelers: 2 });
    await prisma.payment.create({ data: { bookingId: b.id, type: 'PAYMENT', method: 'CASH', amount: 1300, receiptNo: 'R-FORMS', paidOn: new Date('2027-03-01T10:00:00Z') } });
    await asBoss.put(`/api/v1/admin/invoice-forms/branches/${tripoli.id}`).send({ formId: form.id }).expect(200);
    const pdf = await invoiceText(asBoss, b);
    for (const t of ['(Adult)', '($650.00)', '($1,300.00)', '(R-FORMS)', '($0.00)', `(INV-${b.reference})`]) expect(pdf).toContain(t);
    await asBoss.delete(`/api/v1/admin/invoice-forms/${form.id}`).expect(200);
  });
});

describe('preview', () => {
  test('the sample booking, or a real one, printed with the form being designed', async () => {
    const b = await confirmed({ branchId: hamra.id });
    const layout = { elements: [{ id: 'c', type: 'field', x: 50, y: 50, width: 300, field: 'customer.fullName', label: 'Customer:' }, { id: 'r', type: 'field', x: 50, y: 70, width: 300, field: 'booking.reference' }] };
    await asBoss.get('/api/v1/admin/invoice-forms/preview').expect(404); // nothing kept yet
    await asBoss.post('/api/v1/admin/invoice-forms/preview').send({ layout }).expect(204);
    let res = await binary(asBoss.get('/api/v1/admin/invoice-forms/preview')).expect(200);
    expect(res.headers['content-disposition']).toBe('inline; filename="Invoice_preview.pdf"');
    expect(res.body.toString('latin1')).toContain('(Customer: Rana Khoury)');

    await asBoss.post('/api/v1/admin/invoice-forms/preview').send({ layout, reference: b.reference }).expect(204);
    res = await binary(asBoss.get('/api/v1/admin/invoice-forms/preview')).expect(200);
    expect(res.body.toString('latin1')).toContain(`(${b.reference})`);

    await asBoss.post('/api/v1/admin/invoice-forms/preview').send({ layout, reference: 'ZZZZZZ' }).expect(404);
    await asBoss.post('/api/v1/admin/invoice-forms/preview').send({ layout: { elements: [{ id: 'x', type: 'field', x: 1, y: 1, width: 50, field: 'nope.nothing' }] } }).expect(400);
  });
});
