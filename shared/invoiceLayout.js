// The layout of an invoice form that head office designs (M6, /admin/invoice-forms): elements placed on an A4 page.
// One file for the server (validation, the PDF) and the designer page (the same geometry on screen).
//
// Positions and sizes are PDF points (1/72 inch) from the top-left corner of the page.
//   field  a database field, for example "customer.fullName", with an optional label printed before it
//   text   fixed text
//   line   a horizontal rule
//   table  one row per item of a list (travelers, extras, payments, price lines), with chosen columns
//   logo   the agency logo (DOC-03, KAN-102), as tall as its width allows
// Text and fields wrap inside their width. A table grows with its rows, and a wrapped text grows with its lines:
// everything placed below it moves down by as much, and continues on a new page when needed.
const { z } = require('zod');

const INVOICE_PAGE = Object.freeze({ width: 595.28, height: 841.89, margin: 40 });
const LINE_HEIGHT = 1.35; // a line of text, times the font size
const ROW_HEIGHT = 1.6; // a table row, times the font size
const SAMPLE_ROWS = 2; // the rows a table shows in the designer (the PDF has as many as the booking)
const LETTER_EM = 0.56; // the widest letter the PDF writer counts (bold), times the font size
// The agency logo's height for its width (server/assets/agency-logo.png is 399 x 180 pixels; a test checks it).
const LOGO_RATIO = 180 / 399;
const LOGO_MIN_WIDTH = 30;

// The height the designer shows; the PDF may be taller (wrapped text, more table rows).
function designedHeight(el) {
  if (el.type === 'line') return 1;
  if (el.type === 'logo') return el.width * LOGO_RATIO;
  if (el.type === 'table') return el.size * ROW_HEIGHT * (1 + SAMPLE_ROWS);
  return el.size * LINE_HEIGHT;
}

const ALIGNS = ['left', 'center', 'right'];
const number = (min, max, what) =>
  z
    .number({ invalid_type_error: `${what} must be a number.`, required_error: `${what} is missing.` })
    .min(min, `${what} must be at least ${min}.`)
    .max(max, `${what} must be at most ${Math.floor(max)}.`);

const base = {
  id: z.string().min(1).max(40),
  x: number(0, INVOICE_PAGE.width, 'The left position'),
  y: number(0, INVOICE_PAGE.height, 'The top position'),
  width: number(5, INVOICE_PAGE.width, 'The width'),
};
const size = number(6, 36, 'The font size').default(10);
const style = { size, bold: z.boolean().default(false), align: z.enum(ALIGNS).default('left') };
const name = /^[a-zA-Z][a-zA-Z0-9]*$/;

const fieldElement = z.object({
  ...base,
  type: z.literal('field'),
  field: z.string().regex(/^[a-zA-Z][a-zA-Z0-9]*\.[a-zA-Z][a-zA-Z0-9]*$/, 'Choose a field.'),
  label: z.string().max(80, 'Keep the label under 80 characters.').default(''),
  ...style,
});
const textElement = z.object({
  ...base,
  type: z.literal('text'),
  text: z.string().trim().min(1, 'Type the text, or delete the element.').max(500, 'Keep a text under 500 characters.'),
  ...style,
});
const lineElement = z.object({ ...base, type: z.literal('line') });
const logoElement = z.object({ ...base, type: z.literal('logo') });
const tableColumn = z.object({
  field: z.string().regex(name, 'Choose a column.'),
  label: z.string().max(40, 'Keep a column title under 40 characters.').default(''),
  weight: z.number().int().min(1).max(10).default(1), // its share of the table's width
  align: z.enum(ALIGNS).default('left'),
});
const tableElement = z.object({
  ...base,
  type: z.literal('table'),
  entity: z.string().regex(name, 'Choose a list.'),
  columns: z.array(tableColumn).min(1, 'A table needs at least one column.').max(10, 'A table can have at most 10 columns.'),
  size,
});

const invoiceLayout = z
  .object({
    elements: z
      .array(z.discriminatedUnion('type', [fieldElement, textElement, lineElement, tableElement, logoElement]))
      .max(200, 'A layout can have at most 200 elements.'),
  })
  .superRefine((layout, ctx) => {
    layout.elements.forEach((el, i) => {
      if (el.x + el.width > INVOICE_PAGE.width + 0.5) {
        ctx.addIssue({ code: 'custom', path: ['elements', i, 'width'], message: 'Keep every element inside the page: make it narrower or move it left.' });
      }
      if (el.type === 'logo' && el.width < LOGO_MIN_WIDTH) {
        ctx.addIssue({ code: 'custom', path: ['elements', i, 'width'], message: `Make the logo at least ${LOGO_MIN_WIDTH} points wide.` });
      }
      if (el.type === 'logo' && el.y + designedHeight(el) > INVOICE_PAGE.height + 0.5) {
        ctx.addIssue({ code: 'custom', path: ['elements', i, 'y'], message: 'Keep the logo inside the page: move it up or make it narrower.' });
      }
      const letter = Math.ceil(el.size * LETTER_EM);
      if ((el.type === 'text' || el.type === 'field') && el.width < letter) {
        ctx.addIssue({ code: 'custom', path: ['elements', i, 'width'], message: `At ${el.size} pt a letter needs ${letter} points: make this element wider or its font smaller.` });
      }
    });
  });

// The standard invoice, as a layout to start from (the same content as the built-in invoice).
let n = 0;
const at = (type, x, y, width, more) => ({ id: `std-${(n += 1)}`, type, x, y, width, ...more });
const field = (f, x, y, width, more = {}) => at('field', x, y, width, { field: f, label: '', size: 10, bold: false, align: 'left', ...more });
const text = (t, x, y, width, more = {}) => at('text', x, y, width, { text: t, size: 10, bold: false, align: 'left', ...more });
const line = (y) => at('line', 50, y, 495, {});
const col = (f, label, weight = 1, align = 'left') => ({ field: f, label, weight, align });
const pair = (label, f, y) => [text(label, 50, y, 115, { bold: true }), field(f, 170, y, 375)];

const LOGO_ROOM = 58; // the logo (110 points wide, 50 tall) above the agency name
const below = (els) => els.map((el) => ({ ...el, y: el.y + LOGO_ROOM }));

const STANDARD_INVOICE_LAYOUT = Object.freeze({
  elements: [
    at('logo', 50, 32, 110, {}),
    ...below([
      field('agency.name', 50, 50, 495, { size: 11, bold: true }),
      field('agency.address', 50, 66, 220, { size: 9 }),
      field('agency.phone', 275, 66, 110, { size: 9 }),
      field('agency.email', 390, 66, 155, { size: 9 }),
      text('Invoice', 50, 92, 200, { size: 14, bold: true }),
      line(114),
      ...pair('Invoice number', 'invoice.number', 122),
      ...pair('Booking reference', 'booking.reference', 136),
      ...pair('Invoice date', 'invoice.date', 150),
      text('Customer', 50, 164, 115, { bold: true }),
      field('customer.fullName', 170, 164, 170),
      field('customer.email', 345, 164, 200),
      text('Trip', 50, 192, 200, { bold: true }),
      line(208),
      field('package.title', 50, 214, 300),
      field('destination.name', 355, 214, 95),
      field('destination.country', 455, 214, 90),
      field('departure.departureDate', 50, 228, 150, { label: 'From' }),
      field('departure.returnDate', 205, 228, 150, { label: 'to' }),
      at('table', 50, 252, 495, {
        entity: 'priceLines',
        size: 10,
        columns: [col('description', 'Description', 4), col('unitPrice', 'Price', 1, 'right'), col('count', 'Travelers', 1, 'right'), col('amount', 'Amount', 1, 'right')],
      }),
      line(304),
      text('Total', 50, 310, 200, { bold: true }),
      field('booking.totalPrice', 345, 310, 200, { bold: true, align: 'right' }),
      text('Payments', 50, 340, 200, { bold: true }),
      at('table', 50, 358, 495, {
        entity: 'payments',
        size: 10,
        columns: [col('paidOn', 'Date', 2), col('type', 'Type', 2), col('method', 'Method', 2), col('receiptNo', 'Receipt', 2), col('amount', 'Amount', 2, 'right')],
      }),
      line(410),
      text('Total paid', 50, 416, 200, { bold: true }),
      field('invoice.totalPaid', 345, 416, 200, { bold: true, align: 'right' }),
      text('Balance', 50, 430, 200, { bold: true }),
      field('invoice.balance', 345, 430, 200, { bold: true, align: 'right' }),
      field('agency.name', 50, 470, 495, { size: 9, label: 'Thank you for travelling with' }),
    ]),
  ],
});

module.exports = {
  INVOICE_PAGE,
  INVOICE_LINE_HEIGHT: LINE_HEIGHT,
  INVOICE_ROW_HEIGHT: ROW_HEIGHT,
  INVOICE_SAMPLE_ROWS: SAMPLE_ROWS,
  INVOICE_LOGO_RATIO: LOGO_RATIO,
  INVOICE_LOGO_MIN_WIDTH: LOGO_MIN_WIDTH,
  designedHeight,
  invoiceLayoutSchema: invoiceLayout,
  STANDARD_INVOICE_LAYOUT,
};
