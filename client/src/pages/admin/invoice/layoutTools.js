// Helpers for the invoice form designer (/admin/invoice-forms/:id). Positions are PDF points, as in
// shared/invoiceLayout.js; the page is drawn SCALE screen pixels per point.
import { INVOICE_PAGE, designedHeight } from '@bb/shared';
import { tx } from '../../../lib/text.js';

export const PAGE = INVOICE_PAGE;
export const SCALE = 1.2;
export const DRAG_TYPE = 'application/x-bb-invoice-element';

export const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
export const snap = (v) => Math.round(v);
export const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`).slice(0, 40);

// Just below the lowest element: where "Add" puts a new one.
export function nextY(elements) {
  const bottom = elements.reduce((m, el) => Math.max(m, el.y + designedHeight(el)), 32);
  return clamp(snap(bottom + 8), 0, PAGE.height - 40);
}

export const entityOf = (entities, key) => entities.find((e) => e.key === key);
export function fieldOf(entities, ref) {
  const [entityKey, fieldKey] = ref.split('.');
  const entity = entityOf(entities, entityKey);
  return { entity, field: entity?.fields.find((f) => f.key === fieldKey) };
}

// Keeps an element inside the page.
function placed(el, at) {
  const width = Math.min(el.width, PAGE.width - 20);
  return { ...el, width, x: clamp(snap(at.x), 0, PAGE.width - width), y: clamp(snap(at.y), 0, PAGE.height - 20) };
}

export const fieldElement = (ref, at) =>
  placed({ id: newId(), type: 'field', x: 0, y: 0, width: 200, field: ref, label: '', size: 10, bold: false, align: 'left' }, at);
export const textElement = (at) => placed({ id: newId(), type: 'text', x: 0, y: 0, width: 200, text: tx('New text'), size: 10, bold: false, align: 'left' }, at);
export const lineElement = (at) => placed({ id: newId(), type: 'line', x: 0, y: 0, width: 495 }, at);
export const logoElement = (at) => placed({ id: newId(), type: 'logo', x: 0, y: 0, width: 110 }, at);

const column = (entity, key) => ({ field: key, label: entity.fields.find((f) => f.key === key)?.label ?? key, weight: 1, align: 'left' });
export const tableElement = (entity, keys, at) =>
  placed({ id: newId(), type: 'table', x: 0, y: 0, width: 495, entity: entity.key, size: 10, columns: keys.map((k) => column(entity, k)) }, at);
export const addColumn = (table, entity, key) => ({ ...table, columns: [...table.columns, column(entity, key)] });

// A fresh copy of a layout (new ids), for "Start from the standard layout".
export const copyLayout = (layout) => layout.elements.map((el) => ({ ...el, id: newId(), ...(el.columns && { columns: el.columns.map((c) => ({ ...c })) }) }));

// What an element is, for screen readers and the properties panel.
export function describe(el, entities) {
  if (el.type === 'text') return tx('Text: {{text}}', { text: el.text });
  if (el.type === 'line') return tx('Line');
  if (el.type === 'logo') return tx('Agency logo');
  if (el.type === 'table') return tx('Table: {{value}}', { value: entityOf(entities, el.entity)?.label ?? el.entity });
  const { entity, field } = fieldOf(entities, el.field);
  return tx('Field: {{value}} › {{value2}}', { value: entity?.label ?? '?', value2: field?.label ?? el.field });
}
