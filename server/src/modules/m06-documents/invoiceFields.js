// The fields an invoice layout can print, grouped by entity (the booking and the records around it).
//
// Database entities list their columns straight from the database schema (Prisma's model of schema.prisma), so a
// column added later appears in the designer by itself. Private and internal columns never appear: ids, passwords,
// passports, sessions, two-step secrets, payment gateway ids and the agency's own costs (HIDDEN and each entity's
// `hide`). The query that fills an invoice selects only the listed columns, so nothing else is even read.
//
// Three entities are not tables: the agency (src/config/agency.js), the invoice (computed: number, totals...) and
// the price lines (the booking's lines, as on the review step).
const { Prisma } = require('@prisma/client');
const agency = require('../../config/agency');
const clock = require('../../lib/clock');
const { formatUsd, formatShortDate } = require('../../lib/format');

const HIDDEN = /^id$|Id$|Ids$|hash|secret|token|mfa|password|passport|failed|locked|revoked|session|checkout|deleted|digits|optIn|cost|gateway|updatedAt|ownPhotos/i;

// path: where the entity sits in the booking query. many: a list (printed as a table).
const DATABASE_ENTITIES = [
  { key: 'booking', label: 'Booking', model: 'Booking', path: [], hide: ['holdUntil', 'paymentLinkSentAt', 'paymentLinkOpenedAt', 'cancelReason'] },
  { key: 'customer', label: 'Customer', model: 'Customer', path: ['customer'], hide: ['status'] },
  { key: 'branch', label: 'Branch', model: 'Branch', path: ['branch'], hide: ['active', 'createdAt'] },
  { key: 'agent', label: 'Agent who booked', model: 'StaffUser', path: ['createdByStaff'], only: ['fullName', 'email'] },
  { key: 'package', label: 'Trip', model: 'Package', path: ['departure', 'package'], hide: ['status', 'createdAt', 'childPercent', 'infantPercent'] },
  { key: 'destination', label: 'Destination', model: 'Destination', path: ['departure', 'package', 'destination'], hide: ['status', 'createdAt'] },
  { key: 'departure', label: 'Departure', model: 'Departure', path: ['departure'], hide: ['totalPlaces', 'status', 'cancelReason'] },
  { key: 'promoCode', label: 'Promo code', model: 'PromoCode', path: ['promoCode'], only: ['code', 'kind', 'value'] },
  { key: 'travelers', label: 'Travelers', model: 'Traveler', path: ['travelers'], many: true, orderBy: { id: 'asc' } },
  { key: 'extras', label: 'Extras', model: 'BookingExtra', path: ['extras'], many: true, orderBy: { id: 'asc' } },
  // Refunds count once they are paid back, as on the built-in invoice.
  { key: 'payments', label: 'Payments', model: 'Payment', path: ['payments'], many: true, orderBy: [{ paidOn: 'asc' }, { id: 'asc' }], where: { OR: [{ type: 'PAYMENT' }, { refundStatus: 'COMPLETED' }] } },
];

const LABELS = {
  fullName: 'Full name',
  pricePerPerson: 'Price per person',
  totalPrice: 'Total price',
  singleSupplement: 'Single room supplement',
  promoDiscount: 'Promo discount',
  confirmedAt: 'Confirmed on',
  cancelledAt: 'Cancelled on',
  createdAt: 'Created on',
  durationDays: 'Duration (days)',
  includedServices: 'Included services',
  dateOfBirth: 'Date of birth',
  priceCategory: 'Age group',
  roomNo: 'Room number',
  roomType: 'Room type',
  unitPrice: 'Unit price',
  per: 'Charged per',
  receiptNo: 'Receipt number',
  refundStatus: 'Refund status',
  paidOn: 'Paid on',
  departureDate: 'Departure date',
  returnDate: 'Return date',
};
const humanize = (key) => LABELS[key] ?? key.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()).replace(/ ([A-Z])/g, (_, c) => ` ${c.toLowerCase()}`);
const enumLabel = (v) => String(v).charAt(0) + String(v).slice(1).toLowerCase().replace(/_/g, ' ');

// How a column prints: money, date, number, yes/no, a choice (enum) or text.
function kindOf(entity, f) {
  if (f.kind === 'enum') return 'choice';
  if (f.type === 'Decimal') return entity.key === 'promoCode' ? 'number' : 'money';
  if (f.type === 'DateTime') return 'date';
  if (f.type === 'Int' || f.type === 'Float') return 'number';
  if (f.type === 'Boolean') return 'yesno';
  return 'text';
}

function format(kind, v) {
  if (v === null || v === undefined || v === '') return '';
  if (kind === 'money') return formatUsd(v);
  if (kind === 'date') return formatShortDate(v);
  if (kind === 'yesno') return v ? 'Yes' : 'No';
  if (kind === 'choice') return enumLabel(v);
  return String(v);
}

const models = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));
const columnsOf = (e) =>
  models
    .get(e.model)
    .fields.filter((f) => f.kind !== 'object' && !f.isList && !HIDDEN.test(f.name) && !(e.hide ?? []).includes(f.name) && (!e.only || e.only.includes(f.name)))
    .map((f) => ({ key: f.name, label: humanize(f.name), kind: kindOf(e, f) }));

const COMPUTED = {
  agency: { label: 'Agency', fields: [['name', 'Name'], ['address', 'Address'], ['phone', 'Phone'], ['email', 'Email']] },
  invoice: {
    label: 'Invoice',
    fields: [['number', 'Invoice number'], ['date', 'Invoice date'], ['totalPaid', 'Total paid'], ['balance', 'Balance'], ['travelerCount', 'Number of travelers'], ['printedOn', 'Printed on']],
  },
  priceLines: { label: 'Price lines', many: true, fields: [['description', 'Description'], ['unitPrice', 'Unit price'], ['count', 'Quantity'], ['amount', 'Amount']] },
};

// Every entity with its fields, in the order the designer lists them.
const ENTITIES = [
  { key: 'agency', ...COMPUTED.agency, computed: true },
  { key: 'invoice', ...COMPUTED.invoice, computed: true },
  ...DATABASE_ENTITIES.map((e) => ({ ...e, fields: columnsOf(e) })),
  { key: 'priceLines', ...COMPUTED.priceLines, computed: true },
].map((e) => ({ ...e, many: Boolean(e.many), fields: e.fields.map((f) => (Array.isArray(f) ? { key: f[0], label: f[1], kind: 'text' } : f)) }));
const BY_KEY = new Map(ENTITIES.map((e) => [e.key, e]));

// The Prisma select for one invoice: only the listed columns, nested along each entity's path.
function invoiceSelect() {
  const select = { reference: true, confirmedAt: true, totalPrice: true, payments: true };
  for (const e of DATABASE_ENTITIES) {
    let node = select;
    for (const step of e.path) {
      if (!node[step] || node[step] === true) node[step] = { select: {} };
      node = node[step].select;
    }
    for (const f of BY_KEY.get(e.key).fields) node[f.key] = true;
    if (e.path.length && e.many) Object.assign(getNode(select, e.path), { orderBy: e.orderBy, ...(e.where && { where: e.where }) });
  }
  // Totals and price lines need these whatever the layout shows; the branches choose the form (invoiceForms.js).
  Object.assign(select.payments.select, { type: true, amount: true, refundStatus: true });
  Object.assign(select.travelers.select, { price: true, priceCategory: true, roomType: true, roomNo: true });
  Object.assign(select.extras.select, { name: true, unitPrice: true, quantity: true, amount: true, per: true });
  Object.assign(select, { singleSupplement: true, promoDiscount: true });
  select.promoCode.select.code = true;
  select.branchId = true;
  select.customer.select.branchId = true;
  return select;
}
function getNode(select, path) {
  let node = { select };
  for (const step of path) node = node.select[step];
  return node;
}

const pick = (obj, path) => path.reduce((o, step) => (o == null ? o : o[step]), obj);
const formatRow = (entity, row) => Object.fromEntries(entity.fields.map((f) => [f.key, format(f.kind, row?.[f.key])]));

// Every field's printed text for one booking: { customer: { fullName: 'Rana Khoury' }, travelers: [{ ... }], ... }.
// record: the invoiceSelect() row plus priceLines (bookings.invoiceRecord()).
function invoiceValues(record) {
  const out = {};
  for (const e of DATABASE_ENTITIES) {
    const raw = e.path.length ? pick(record, e.path) : record;
    const entity = BY_KEY.get(e.key);
    out[e.key] = e.many ? (raw ?? []).map((row) => formatRow(entity, row)) : raw ? formatRow(entity, raw) : {};
  }
  out.agency = { ...agency };
  let paid = 0;
  for (const p of record.payments ?? []) paid += (p.type === 'REFUND' ? -1 : 1) * Number(p.amount);
  out.invoice = {
    number: `INV-${record.reference}`,
    date: format('date', record.confirmedAt),
    totalPaid: formatUsd(paid),
    balance: formatUsd(Math.max(0, Number(record.totalPrice) - paid)),
    travelerCount: String(record.travelers?.length ?? ''),
    printedOn: format('date', clock.now()),
  };
  out.priceLines = (record.priceLines ?? []).map((l) => ({ description: l.label ?? 'Trip price', unitPrice: formatUsd(l.unitPrice), count: String(l.count), amount: formatUsd(l.amount) }));
  return out;
}

// A made-up booking for the designer's preview and sample values, shaped like a real invoiceSelect() row.
const SAMPLE_RECORD = {
  reference: 'K7P2QX',
  channel: 'AGENT',
  status: 'CONFIRMED',
  pricePerPerson: '890.00',
  totalPrice: '1830.00',
  singleSupplement: '50.00',
  promoDiscount: null,
  currency: 'USD',
  confirmedAt: new Date('2027-03-02T10:00:00Z'),
  cancelledAt: null,
  createdAt: new Date('2027-03-01T09:00:00Z'),
  customer: { fullName: 'Rana Khoury', email: 'rana.khoury@example.com', phone: '+961 70 123 456', createdAt: new Date('2026-11-20T09:00:00Z') },
  branch: { name: 'Beirut - Hamra', city: 'Beirut' },
  createdByStaff: { fullName: 'Nour Saleh', email: 'nour.saleh@example.com' },
  promoCode: { code: 'SUMMER10', kind: 'PERCENT', value: '10' },
  departure: {
    departureDate: new Date('2027-07-03T00:00:00Z'),
    returnDate: new Date('2027-07-08T00:00:00Z'),
    package: {
      title: 'Cappadocia Balloon Weekend',
      description: 'Five days in Cappadocia with a sunrise balloon flight.',
      durationDays: 6,
      pricePerPerson: '890.00',
      singleSupplement: '50.00',
      currency: 'USD',
      includedServices: 'Flights, hotel, breakfast, balloon flight',
      destination: { name: 'Cappadocia', country: 'Turkey', description: 'Fairy chimneys and cave hotels.' },
    },
  },
  travelers: [
    { fullName: 'Rana Khoury', dateOfBirth: new Date('1990-05-01T00:00:00Z'), price: '890.00', priceCategory: 'ADULT', roomNo: 1, roomType: 'DOUBLE' },
    { fullName: 'Karim Khoury', dateOfBirth: new Date('1988-02-11T00:00:00Z'), price: '890.00', priceCategory: 'ADULT', roomNo: 1, roomType: 'DOUBLE' },
  ],
  extras: [{ name: 'Travel insurance', unitPrice: '25.00', per: 'PERSON', quantity: 2, amount: '50.00', refundable: false }],
  payments: [{ type: 'PAYMENT', amount: '1830.00', currency: 'USD', method: 'CASH', receiptNo: 'R-1048', reason: null, refundStatus: null, paidOn: new Date('2027-03-02T10:00:00Z') }],
  priceLines: [
    { label: 'Adult', unitPrice: '890.00', count: 2, amount: '1780.00' },
    { label: 'Travel insurance', unitPrice: '25.00', count: 2, amount: '50.00' },
  ],
};

// For the designer: entities with their fields and a sample value each (lists: two sample rows).
function fieldCatalog() {
  const sample = invoiceValues(SAMPLE_RECORD);
  return ENTITIES.map((e) => ({
    key: e.key,
    label: e.label,
    many: e.many,
    fromDatabase: !e.computed,
    fields: e.fields.map((f) => ({ key: f.key, label: f.label, sample: e.many ? (sample[e.key][0]?.[f.key] ?? '') : (sample[e.key]?.[f.key] ?? '') })),
    ...(e.many && { sampleRows: sample[e.key].slice(0, 2) }),
  }));
}

// The layout's fields, columns and lists must exist: returns the first problem, or null.
function checkLayout(layout) {
  for (const el of layout.elements) {
    if (el.type === 'field') {
      const [entityKey, fieldKey] = el.field.split('.');
      const e = BY_KEY.get(entityKey);
      if (!e || e.many || !e.fields.some((f) => f.key === fieldKey)) return `The field "${el.field}" does not exist. Remove it from the layout.`;
    }
    if (el.type === 'table') {
      const e = BY_KEY.get(el.entity);
      if (!e || !e.many) return `The list "${el.entity}" does not exist. Remove that table from the layout.`;
      const missing = el.columns.find((c) => !e.fields.some((f) => f.key === c.field));
      if (missing) return `The column "${missing.field}" does not exist in ${e.label}. Remove it from the table.`;
    }
  }
  return null;
}

module.exports = { ENTITIES, invoiceSelect, invoiceValues, fieldCatalog, checkLayout, SAMPLE_RECORD };
