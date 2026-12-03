// The A4 page of the invoice designer. Elements sit where the PDF prints them, with sample values. Drag an element to
// move it, drag the bar on its right edge to change its width; with the keyboard, arrows move it by 1 point (Shift: 10)
// and Delete removes it. Fields and lists dragged from the left panel are dropped where the pointer is.
import { useRef } from 'react';
import { INVOICE_LINE_HEIGHT, INVOICE_LOGO_RATIO, INVOICE_ROW_HEIGHT, INVOICE_SAMPLE_ROWS } from '@bb/shared';
import { cx } from '../../../components/ui';
import { DRAG_TYPE, PAGE, SCALE, clamp, describe, entityOf, fieldOf, snap } from './layoutTools.js';
import { tx } from '../../../lib/text.js';

const FONT = 'Helvetica, Arial, sans-serif';
const px = (points) => points * SCALE;

function Content({ el, entities }) {
  const font = { fontFamily: FONT, fontSize: px(el.size ?? 10), lineHeight: INVOICE_LINE_HEIGHT, fontWeight: el.bold ? 700 : 400, textAlign: el.align };
  if (el.type === 'line') return <div className="mt-[3px] border-t border-primary-900" />;
  // The logo the PDF prints, at the height its width gives it.
  if (el.type === 'logo') return <img src="/brand/beyond-borders-logo.png" alt="" draggable={false} className="block w-full" style={{ height: px(el.width * INVOICE_LOGO_RATIO) }} />;
  if (el.type === 'text') return <div style={font} className="whitespace-pre-wrap break-words text-black">{el.text}</div>;
  if (el.type === 'field') {
    const { entity, field } = fieldOf(entities, el.field);
    return (
      <div style={font} className="break-words text-black">
        {el.label && `${el.label} `}
        {field?.sample || <span className="italic text-accent-700">[{entity?.label ?? '?'} › {field?.label ?? el.field}]</span>}
      </div>
    );
  }
  const entity = entityOf(entities, el.entity);
  const rows = entity?.sampleRows ?? [];
  const rowStyle = { gridTemplateColumns: el.columns.map((c) => `${c.weight}fr`).join(' '), height: px(el.size * INVOICE_ROW_HEIGHT), fontFamily: FONT, fontSize: px(el.size) };
  const cell = (c, text, bold) => (
    <span key={c.field} className="truncate px-[3px]" style={{ textAlign: c.align, fontWeight: bold ? 700 : 400 }}>{text}</span>
  );
  return (
    <div className="text-black">
      <div className="grid items-center border-b border-primary-900" style={rowStyle}>{el.columns.map((c) => cell(c, c.label, true))}</div>
      {Array.from({ length: INVOICE_SAMPLE_ROWS }, (_, i) => (
        <div key={i} className="grid items-center text-primary-700" style={rowStyle}>{el.columns.map((c) => cell(c, rows[i]?.[c.field] ?? '', false))}</div>
      ))}
    </div>
  );
}

export default function LayoutCanvas({ elements, entities, selectedId, onSelect, onChange, onRemove, onDrop }) {
  const page = useRef(null);
  const drag = useRef(null);
  const toPoints = (e) => {
    const r = page.current.getBoundingClientRect();
    return { x: (e.clientX - r.left) / SCALE, y: (e.clientY - r.top) / SCALE };
  };

  function begin(e, el, mode) {
    if (e.button !== 0) return;
    e.stopPropagation();
    onSelect(el.id);
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { id: el.id, mode, start: toPoints(e), el };
  }
  function move(e) {
    const d = drag.current;
    if (!d) return;
    const p = toPoints(e);
    const dx = p.x - d.start.x;
    if (d.mode === 'resize') return onChange(d.id, { width: clamp(snap(d.el.width + dx), 10, PAGE.width - d.el.x) });
    onChange(d.id, { x: clamp(snap(d.el.x + dx), 0, PAGE.width - d.el.width), y: clamp(snap(d.el.y + p.y - d.start.y), 0, PAGE.height - 4) });
  }
  const end = () => {
    drag.current = null;
  };
  function keys(e, el) {
    const step = e.shiftKey ? 10 : 1;
    const by = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (by) {
      e.preventDefault();
      onChange(el.id, { x: clamp(el.x + by[0], 0, PAGE.width - el.width), y: clamp(el.y + by[1], 0, PAGE.height - 4) });
    } else if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      onRemove(el.id);
    }
  }

  return (
    <div className="min-w-0 overflow-auto border border-primary-900/10 bg-primary-50 p-4">
      <div
        ref={page}
        aria-label={tx('Invoice page (A4)')}
        role="region"
        className="relative mx-auto bg-white shadow-md"
        style={{ width: px(PAGE.width), height: px(PAGE.height) }}
        onPointerDown={() => onSelect(null)}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes(DRAG_TYPE)) e.preventDefault();
        }}
        onDrop={(e) => {
          const raw = e.dataTransfer.getData(DRAG_TYPE);
          if (!raw) return;
          e.preventDefault();
          onDrop(JSON.parse(raw), toPoints(e));
        }}
      >
        {/* The margins a continued page keeps */}
        <div aria-hidden="true" className="pointer-events-none absolute border border-dashed border-primary-900/10" style={{ left: px(PAGE.margin), top: px(PAGE.margin), width: px(PAGE.width - 2 * PAGE.margin), height: px(PAGE.height - 2 * PAGE.margin) }} />
        {elements.length === 0 && (
          <p className="pointer-events-none absolute inset-x-0 top-1/3 px-8 text-center text-sm text-primary-500">
            {tx('Drag fields here from the list, or start from the standard layout.')}
          </p>
        )}
        {elements.map((el) => {
          const selected = el.id === selectedId;
          return (
            <div
              key={el.id}
              role="button"
              tabIndex={0}
              aria-pressed={selected}
              aria-label={describe(el, entities)}
              onPointerDown={(e) => begin(e, el, 'move')}
              onFocus={() => onSelect(el.id)}
              onKeyDown={(e) => keys(e, el)}
              className={cx(
                'absolute cursor-move touch-none select-none outline-none',
                selected ? 'z-10 ring-2 ring-accent-600' : 'ring-1 ring-primary-900/10 hover:ring-accent-600/50',
              )}
              style={{ left: px(el.x), top: px(el.y) - (el.type === 'line' ? 3 : 0), width: px(el.width), minHeight: el.type === 'line' ? 7 : undefined }}
            >
              <Content el={el} entities={entities} />
              {selected && (
                <span
                  aria-hidden="true"
                  title={tx('Drag to change the width')}
                  className="absolute -right-1.5 top-0 h-full min-h-[12px] w-3 cursor-ew-resize bg-accent-600/70"
                  onPointerDown={(e) => begin(e, el, 'resize')}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
