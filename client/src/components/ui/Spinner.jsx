import { cx } from './cx.js';
import { tx } from '../../lib/text.js';

export default function Spinner({ className, label = tx('Loading') }) {
  return (
    <span role="status" className={cx('inline-flex items-center', className)}>
      <svg className="h-4 w-4 animate-spin" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="10" stroke="currentColor" strokeOpacity="0.25" strokeWidth="4" />
        <path d="M22 12a10 10 0 0 0-10-10" stroke="currentColor" strokeWidth="4" strokeLinecap="round" />
      </svg>
      <span className="sr-only">{tx(label)}</span>
    </span>
  );
}
