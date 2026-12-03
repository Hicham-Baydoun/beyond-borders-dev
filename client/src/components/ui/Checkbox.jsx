// The one shared tick box (UI-07, KAN-132): its label, an optional description under the label, an optional hint and an
// inline error under the box. The whole row is at least 44 px high so it is easy to tap (KAN-84), and the keyboard focus
// ring is visible. Works with react-hook-form's register() or as a plain controlled checkbox.
import { forwardRef, useId } from 'react';
import { cx } from './cx.js';
import { tx } from '../../lib/text.js';

const Checkbox = forwardRef(function Checkbox({ label, description, hint, error, id, className, ...props }, ref) {
  const autoId = useId();
  const fieldId = id || autoId;
  const describedBy =
    [hint && !error && `${fieldId}-hint`, error && `${fieldId}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('space-y-1', className)}>
      <label
        htmlFor={fieldId}
        className={cx(
          'flex min-h-11 cursor-pointer items-start gap-3 py-2.5 text-sm text-primary-900',
          props.disabled && 'cursor-default opacity-60',
        )}
      >
        <input
          ref={ref}
          id={fieldId}
          type="checkbox"
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className={cx(
            'h-5 w-5 shrink-0 rounded-[2px] accent-primary-900',
            'focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-900/30 focus-visible:ring-offset-2',
            error && 'ring-2 ring-danger-600/40',
          )}
          {...props}
        />
        <span className="min-w-0">
          {tx(label)}
          {description && <span className="mt-0.5 block text-xs text-primary-600">{tx(description)}</span>}
        </span>
      </label>
      {hint && !error && (
        <p id={`${fieldId}-hint`} className="text-xs text-slate-500">
          {tx(hint)}
        </p>
      )}
      {error && (
        <p id={`${fieldId}-error`} className="flex items-start gap-1 text-xs font-medium text-danger-700">
          <span aria-hidden="true">⚠</span>
          {tx(error)}
        </p>
      )}
    </div>
  );
});

export default Checkbox;
