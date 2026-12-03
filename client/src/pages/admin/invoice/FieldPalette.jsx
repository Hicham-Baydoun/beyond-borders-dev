// The designer's left panel: every entity with its fields under it (from the database), plus text, lines and the logo.
// Drag an item onto the page, or click it to add it below the last element. A list (travelers, payments...) is
// added as a table; clicking one of its fields while its table is selected adds that column.
import { useState } from 'react';
import { Badge, Input } from '../../../components/ui';
import { DRAG_TYPE } from './layoutTools.js';
import { tx } from '../../../lib/text.js';

const drag = (item) => (e) => {
  e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(item));
  e.dataTransfer.effectAllowed = 'copy';
};

// A list row, not an action: the shared Button (uppercase, centred, 44 px) does not fit here, so the row keeps its own
// styling, with the same focus ring as the shared controls.
function Item({ item, onAdd, children, title }) {
  return (
    <button
      type="button"
      draggable
      onDragStart={drag(item)}
      onClick={() => onAdd(item)}
      title={title}
      className="flex w-full items-baseline justify-between gap-2 px-2 py-1.5 text-start text-sm hover:bg-primary-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-900/30"
    >
      {children}
    </button>
  );
}

export default function FieldPalette({ entities, selectedTable, onAdd }) {
  const [find, setFind] = useState('');
  const term = find.trim().toLowerCase();
  const matches = (e, f) => !term || f.label.toLowerCase().includes(term) || e.label.toLowerCase().includes(term);

  return (
    <aside aria-labelledby="palette-title" className="space-y-4">
      <div>
        <h2 id="palette-title" className="text-xl">{tx('Fields')}</h2>
        <p className="mt-1 text-xs text-primary-600">{tx('Drag a field onto the page, or click it to add it under the last element.')}</p>
      </div>
      <Input label={tx('Find a field')} type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder={tx('For example email')} />

      <div className="border border-primary-900/10">
        <p className="border-b border-primary-900/10 bg-primary-50 px-2 py-1.5 text-xs font-semibold uppercase tracking-wider text-primary-600">{tx('Layout')}</p>
        <Item item={{ kind: 'text' }} onAdd={onAdd}>{tx('Text')}</Item>
        <Item item={{ kind: 'line' }} onAdd={onAdd}>{tx('Line')}</Item>
        <Item item={{ kind: 'logo' }} onAdd={onAdd}>{tx('Agency logo')}</Item>
      </div>

      <div className="border border-primary-900/10">
        {entities.map((e) => {
          const fields = e.fields.filter((f) => matches(e, f));
          if (!fields.length) return null;
          const tableSelected = selectedTable?.entity === e.key;
          return (
            <details key={e.key} open={term ? true : undefined} className="border-b border-primary-900/10 last:border-b-0">
              <summary className="flex cursor-pointer items-center gap-2 px-2 py-2 text-sm font-semibold text-primary-900">
                {e.label}
                {e.many && <Badge tone="neutral">{tx('list')}</Badge>}
                {!e.fromDatabase && <span className="text-xs font-normal text-primary-500">{tx('computed')}</span>}
              </summary>
              <div className="pb-2">
                {e.many && (
                  <Item item={{ kind: 'table', entity: e.key }} onAdd={onAdd}>
                    <span className="font-semibold text-accent-800">{tx('+ Add as a table')}</span>
                  </Item>
                )}
                {e.many && <p className="px-2 pb-1 text-xs text-primary-500">{tableSelected ? tx('Click a field to add it as a column of the selected table.') : tx('Fields of a list are table columns.')}</p>}
                <ul>
                  {fields.map((f) => (
                    <li key={f.key}>
                      <Item item={{ kind: 'field', entity: e.key, field: f.key }} onAdd={onAdd} title={f.sample ? tx('Example: {{sample}}', { sample: f.sample }) : undefined}>
                        <span className="ps-2">{f.label}</span>
                        <span className="max-w-[45%] truncate text-xs text-primary-500">{f.sample}</span>
                      </Item>
                    </li>
                  ))}
                </ul>
              </div>
            </details>
          );
        })}
      </div>
    </aside>
  );
}
