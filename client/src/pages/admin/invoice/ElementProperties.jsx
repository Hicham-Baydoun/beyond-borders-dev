// The designer's right panel: the selected element's position, size and style; a table's columns.
import { useState } from 'react';
import { Button, Checkbox, Input, Select, Textarea } from '../../../components/ui';
import { PAGE, addColumn, clamp, describe, entityOf } from './layoutTools.js';
import { mark, tx } from '../../../lib/text.js';

const SIZES = [7, 8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36].map((s) => ({ value: String(s), label: `${s} pt` }));
const ALIGNS = [
  { value: 'left', label: mark('Left') },
  { value: 'center', label: mark('Center') },
  { value: 'right', label: mark('Right') },
];
const SHARES = Array.from({ length: 10 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

function NumberInput({ label, value, min, max, onChange }) {
  return (
    <Input
      label={label}
      type="number"
      inputMode="numeric"
      min={min}
      max={Math.floor(max)}
      value={Math.round(value)}
      onChange={(e) => {
        const v = Number(e.target.value);
        if (e.target.value !== '' && !Number.isNaN(v)) onChange(clamp(v, min, max));
      }}
    />
  );
}

function Columns({ el, entity, onChange }) {
  const [adding, setAdding] = useState('');
  const set = (i, patch) => onChange({ columns: el.columns.map((c, j) => (j === i ? { ...c, ...patch } : c)) });
  const moveBy = (i, by) => {
    const cols = [...el.columns];
    [cols[i], cols[i + by]] = [cols[i + by], cols[i]];
    onChange({ columns: cols });
  };
  const unused = (entity?.fields ?? []).filter((f) => !el.columns.some((c) => c.field === f.key));
  // The choice counts only while the table still lacks that field (it may have been added from the field list).
  const pending = unused.some((f) => f.key === adding) ? adding : '';
  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-semibold text-primary-900">{tx('Columns')}</legend>
      {el.columns.map((c, i) => (
        <div key={c.field} className="space-y-2 border border-primary-900/10 p-2">
          <p className="text-xs font-semibold text-primary-600">{entity?.fields.find((f) => f.key === c.field)?.label ?? c.field}</p>
          <Input label={tx('Column title')} value={c.label} maxLength={40} onChange={(e) => set(i, { label: e.target.value })} />
          <div className="grid grid-cols-2 gap-2">
            <Select label={tx('Width share')} value={String(c.weight)} options={SHARES} onChange={(e) => set(i, { weight: Number(e.target.value) })} />
            <Select label={tx('Align')} value={c.align} options={ALIGNS} onChange={(e) => set(i, { align: e.target.value })} />
          </div>
          <div className="flex flex-wrap gap-1">
            <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => moveBy(i, -1)} aria-label={tx('Move {{value}} left', { value: c.label || c.field })}>←</Button>
            <Button size="sm" variant="ghost" disabled={i === el.columns.length - 1} onClick={() => moveBy(i, 1)} aria-label={tx('Move {{value}} right', { value: c.label || c.field })}>→</Button>
            <Button size="sm" variant="ghost" disabled={el.columns.length === 1} onClick={() => onChange({ columns: el.columns.filter((_, j) => j !== i) })}>{tx('Remove column')}</Button>
          </div>
        </div>
      ))}
      {unused.length > 0 && el.columns.length < 10 && (
        <div className="flex items-end gap-2">
          <Select label={tx('Add a column')} className="min-w-0 flex-1" value={pending} placeholder={tx('Choose a field')} options={unused.map((f) => ({ value: f.key, label: f.label }))} onChange={(e) => setAdding(e.target.value)} />
          <Button
            variant="secondary"
            disabled={!pending}
            onClick={() => {
              onChange({ columns: addColumn(el, entity, pending).columns });
              setAdding('');
            }}
          >
            {tx('Add')}
          </Button>
        </div>
      )}
    </fieldset>
  );
}

export default function ElementProperties({ el, entities, onChange, onRemove, onDuplicate }) {
  if (!el) {
    return (
      <aside aria-labelledby="props-title" className="space-y-2 text-sm text-primary-700">
        <h2 id="props-title" className="text-xl text-primary-900">{tx('Element')}</h2>
        <p>{tx('Select an element on the page to change it.')}</p>
        <ul className="list-disc space-y-1 ps-5 text-xs text-primary-600">
          <li>{tx('Drag it to move it; drag the bar on its right edge to make it wider or narrower.')}</li>
          <li>{tx('Arrow keys move it by 1 point, with Shift by 10. Delete removes it.')}</li>
          <li>{tx('A table gets as many rows as the booking has; what is below it moves down, and long tables continue on the next page.')}</li>
          <li>{tx('A field with nothing to print (for example the branch of an online booking) is left out, with its label.')}</li>
        </ul>
      </aside>
    );
  }
  const entity = el.type === 'table' ? entityOf(entities, el.entity) : null;
  return (
    <aside aria-labelledby="props-title" className="space-y-4">
      <div>
        <h2 id="props-title" className="text-xl">{tx('Element')}</h2>
        <p className="mt-1 text-sm text-primary-600">{describe(el, entities)}</p>
      </div>
      <div className="grid grid-cols-3 gap-2">
        <NumberInput label={tx('Left')} value={el.x} min={0} max={PAGE.width - el.width} onChange={(x) => onChange({ x })} />
        <NumberInput label={tx('Top')} value={el.y} min={0} max={PAGE.height - 4} onChange={(y) => onChange({ y })} />
        <NumberInput label={tx('Width')} value={el.width} min={10} max={PAGE.width - el.x} onChange={(width) => onChange({ width })} />
      </div>
      {el.type === 'text' && <Textarea label={tx('Text')} rows={3} maxLength={500} value={el.text} onChange={(e) => onChange({ text: e.target.value })} />}
      {el.type === 'field' && (
        <Input label={tx('Label before the value')} hint={tx('For example “Invoice number:”. Leave empty for the value alone.')} maxLength={80} value={el.label} onChange={(e) => onChange({ label: e.target.value })} />
      )}
      {el.type !== 'line' && el.type !== 'logo' && (
        <div className="grid grid-cols-2 gap-2">
          <Select label={tx('Font size')} value={String(el.size)} options={SIZES} onChange={(e) => onChange({ size: Number(e.target.value) })} />
          {el.type !== 'table' && <Select label={tx('Align')} value={el.align} options={ALIGNS} onChange={(e) => onChange({ align: e.target.value })} />}
        </div>
      )}
      {(el.type === 'text' || el.type === 'field') && <Checkbox label={tx('Bold')} checked={el.bold} onChange={(e) => onChange({ bold: e.target.checked })} />}
      {el.type === 'table' && <Columns el={el} entity={entity} onChange={onChange} />}
      {el.type === 'logo' && <p className="text-xs text-primary-600">{tx('The logo keeps its proportions: its width sets its height.')}</p>}
      <div className="flex flex-wrap gap-2 border-t border-primary-900/10 pt-4">
        <Button variant="secondary" size="sm" onClick={onDuplicate}>{tx('Duplicate')}</Button>
        <Button variant="danger" size="sm" onClick={onRemove}>{tx('Delete element')}</Button>
      </div>
    </aside>
  );
}
