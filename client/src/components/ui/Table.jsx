// Staff tables scroll inside their own box on small screens, so the page never scrolls sideways (KAN-84).
// columns: [{ key, header, align?: 'right' | 'start' | 'end', render?: (row) => node }]
import { cx } from './cx.js';
import { tx } from '../../lib/text.js';

const alignment = { right: 'text-end', start: 'text-start', end: 'text-end' };

export default function Table({ columns, rows, rowKey = 'id', caption, empty = tx('Nothing to show yet.'), className }) {
  return (
    // relative: keeps absolutely positioned content (sr-only labels) inside the scroll box; otherwise Safari
    // counts it toward the page width and the page scrolls sideways.
    <div className={cx('relative overflow-x-auto rounded-2xl border border-slate-200 bg-surface shadow-card', className)}>
      <table className="min-w-full divide-y divide-slate-200 text-sm">
        {caption && <caption className="sr-only">{tx(caption)}</caption>}
        <thead className="bg-slate-50">
          <tr>
            {columns.map((c) => (
              <th
                key={c.key}
                scope="col"
                className={cx(
                  'whitespace-nowrap px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-500',
                  alignment[c.align] ?? 'text-start',
                )}
              >
                {tx(c.header)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr>
              <td colSpan={columns.length} className="px-4 py-8 text-center text-slate-500">
                {empty}
              </td>
            </tr>
          ) : (
            rows.map((row) => (
              <tr key={row[rowKey]} className="hover:bg-slate-50/70">
                {columns.map((c) => (
                  <td key={c.key} className={cx('whitespace-nowrap px-4 py-3', alignment[c.align])}>
                    {c.render ? c.render(row) : row[c.key]}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}
