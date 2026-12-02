// The invoice layout head office designs (/admin/invoice-layout): saving versions, and printing a booking with it.
//
// Printing: elements are drawn top to bottom at their positions. Text and fields wrap inside their width, and a
// table has as many rows as the booking (travelers, payments...). When an element ends lower than the designer
// showed, everything placed below it moves down by the difference; anything that no longer fits goes on a new page
// (a table repeats its header there). Positions are measured on one long strip: page 1 is [0, bottom margin), each
// next page holds the following stretch between the top and bottom margins.
const { INVOICE_PAGE: PAGE, INVOICE_LINE_HEIGHT, INVOICE_ROW_HEIGHT, designedHeight } = require('@bb/shared');
const { createPdf } = require('../../adapters/pdf');
const { Events, emit } = require('../../lib/eventBus');
const { badRequest, conflict } = require('../../lib/errors');
const bookings = require('../m04-booking/service');
const fields = require('./invoiceFields');
const repo = require('./repository');

const BOTTOM = PAGE.height - PAGE.margin;
const CONTENT = BOTTOM - PAGE.margin;
const pageStart = (page) => (page === 0 ? 0 : BOTTOM + (page - 1) * CONTENT);
const locate = (v) => (v < BOTTOM ? { page: 0, top: v } : { page: 1 + Math.floor((v - BOTTOM) / CONTENT), top: PAGE.margin + ((v - BOTTOM) % CONTENT) });
// Where a block of height h meant for v really goes: the next page when it would cross the bottom margin (unless it
// already starts a page, so a block taller than a page still prints).
function fit(v, h) {
  const { page, top } = locate(v);
  const first = page === 0 ? 0 : PAGE.margin;
  return top + h > BOTTOM + 0.01 && top > first + 0.01 ? pageStart(page + 1) : v;
}

const valueOf = (values, ref) => {
  const [entity, field] = ref.split('.');
  return values[entity]?.[field] ?? '';
};

// The blocks one element prints, top to bottom: [{ h, draw(page, top), header? }].
function blocksOf(el, values, pdf) {
  if (el.type === 'line') return [{ h: 1, draw: (page, top) => pdf.drawLine(page, { x: el.x, top, width: el.width }) }];
  if (el.type === 'table') return tableBlocks(el, values, pdf);
  let text = el.text;
  if (el.type === 'field') {
    const value = valueOf(values, el.field);
    if (!value) return []; // nothing to print, not even the label
    text = [el.label, value].filter(Boolean).join(' ');
  }
  const h = el.size * INVOICE_LINE_HEIGHT;
  return pdf.wrapText(text, el.size, el.bold, el.width).map((line) => ({
    h,
    draw: (page, top) => pdf.drawText(page, { x: el.x, top, text: line, size: el.size, bold: el.bold, align: el.align, width: el.width }),
  }));
}

function tableBlocks(el, values, pdf) {
  const total = el.columns.reduce((n, c) => n + c.weight, 0);
  let left = el.x;
  const cols = el.columns.map((c) => {
    const width = (el.width * c.weight) / total;
    const col = { ...c, x: left, width };
    left += width;
    return col;
  });
  const h = el.size * INVOICE_ROW_HEIGHT;
  const pad = 3;
  const cells = (row, bold, gray = false) => (page, top) => {
    for (const c of cols) pdf.drawText(page, { x: c.x + pad, top: top + el.size * 0.3, text: row(c), size: el.size, bold, gray, align: c.align, width: c.width - pad * 2 });
  };
  const header = {
    h,
    header: true,
    draw: (page, top) => {
      cells((c) => c.label, true)(page, top);
      pdf.drawLine(page, { x: el.x, top: top + h - 1, width: el.width });
    },
  };
  const rows = values[el.entity] ?? [];
  if (!rows.length) return [header, { h, draw: cells((c) => (c === cols[0] ? 'None' : ''), false, true) }];
  return [header, ...rows.map((row) => ({ h, draw: cells((c) => row[c.field] ?? '', false) }))];
}

// layout: a valid layout (checked with invoiceLayoutSchema and fields.checkLayout); values: fields.invoiceValues().
function renderLayout(layout, values, { title = 'Invoice' } = {}) {
  const pdf = createPdf({ title });
  const moves = []; // { from, by }: elements placed at or below `from` move down by `by`
  const shiftAt = (y) => moves.reduce((n, m) => (y >= m.from - 0.01 ? n + m.by : n), 0);
  const elements = [...layout.elements].sort((a, b) => a.y - b.y || a.x - b.x);
  for (const el of elements) {
    const blocks = blocksOf(el, values, pdf);
    if (!blocks.length) continue;
    const planned = el.y + shiftAt(el.y);
    const start = fit(planned, blocks[0].h);
    if (start > planned) moves.push({ from: el.y, by: start - planned }); // its row starts the next page
    const header = blocks.find((b) => b.header);
    let v = start;
    blocks.forEach((block, i) => {
      let at = fit(v, block.h);
      if (i > 0 && at > v && header && !block.header) {
        const { page, top } = locate(at); // a table continues on a new page: its header again first
        header.draw(page, top);
        at += header.h;
      }
      const { page, top } = locate(at);
      block.draw(page, top);
      v = at + block.h;
    });
    const extra = v - start - designedHeight(el);
    if (extra > 0.01) moves.push({ from: el.y + designedHeight(el), by: extra });
  }
  return pdf.toBuffer();
}

// ---------- Versions ----------
// Every save is a new version; the newest one prints. A version without a layout means the built-in invoice.

const MSG = { generation: 'Could not create the invoice with this layout. Check the layout, or switch back to the standard invoice.' };

const versionDto = (v) => ({ id: v.id, builtIn: v.layout === null, createdAt: v.createdAt, createdBy: v.createdByName });

// The layout in use, or null for the built-in invoice.
async function current() {
  return (await repo.latestInvoiceLayout())?.layout ?? null;
}

function assertKnownFields(layout) {
  const problem = fields.checkLayout(layout);
  if (problem) throw badRequest(problem, { layout: [problem] });
}

// layout: the one in use (null: the built-in invoice); lastDesigned: the newest designed one, to go on editing it after
// going back to the built-in invoice.
async function designerData() {
  const [latest, designed, history] = await Promise.all([repo.latestInvoiceLayout(), repo.latestDesignedInvoiceLayout(), repo.invoiceLayoutHistory(20)]);
  return { layout: latest?.layout ?? null, lastDesigned: designed?.layout ?? null, history: history.map(versionDto), entities: fields.fieldCatalog() };
}

// layout: a valid layout, or null to go back to the built-in invoice. actor: the super admin.
async function save(layout, actor) {
  if (layout) assertKnownFields(layout);
  const v = await repo.createInvoiceLayout({ layout, createdById: actor.id, createdByName: actor.name });
  emit(Events.INVOICE_LAYOUT_CHANGED, { actor, entity: 'invoice_layout', entityId: v.id, builtIn: layout === null, elements: layout?.elements.length ?? 0 });
  return versionDto(v);
}

function print(layout, record) {
  try {
    return renderLayout(layout, fields.invoiceValues(record), { title: `Invoice ${record.reference}` });
  } catch (err) {
    console.error(`Could not print invoice ${record.reference} with the saved layout:`, err.message); // Table 27
    throw conflict(MSG.generation);
  }
}

// The invoice of a booking with this layout.
async function invoiceWithLayout(layout, bookingId) {
  return print(layout, await bookings.invoiceRecord(bookingId, fields.invoiceSelect()));
}

// The designer's preview: a real booking (any status; head office sees every booking) or the sample booking.
async function preview(layout, reference, user) {
  assertKnownFields(layout);
  if (!reference) return print(layout, fields.SAMPLE_RECORD);
  const b = await bookings.findForDocuments(reference, user);
  return invoiceWithLayout(layout, b.id);
}

module.exports = { renderLayout, current, designerData, save, invoiceWithLayout, preview, MSG };
