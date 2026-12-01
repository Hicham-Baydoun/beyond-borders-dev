// A tick box with its label, an optional hint and an inline error (UI-07). The whole row is at least 44 px high so it
// is easy to tap (KAN-84), and the keyboard focus ring is visible. Works with react-hook-form's register() or as a
// plain controlled checkbox.
import { forwardRef, useId } from 'react';
import { cx } from './cx.js';

const Checkbox = forwardRef(function Checkbox({ label, hint, error, id, className, ...props }, ref) {
  const autoId = useId();
  const fieldId = id || autoId;
  const describedBy =
    [hint && !error && `${fieldId}-hint`, error && `${fieldId}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('space-y-1', className)}>
      <label htmlFor={fieldId} className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-primary-900">
        <input
          ref={ref}
          id={fieldId}
          type="checkbox"
          aria-describedby={describedBy}
          aria-invalid={error ? true : undefined}
          className="h-5 w-5 shrink-0 rounded-[2px] accent-primary-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-900/30 focus-visible:ring-offset-2"
          {...props}
        />
        <span>{label}</span>
      </label>
      {hint && !error && (
        <p id={`${fieldId}-hint`} className="text-xs text-slate-500">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${fieldId}-error`} className="flex items-start gap-1 text-xs font-medium text-danger-700">
          <span aria-hidden="true">⚠</span>
          {error}
        </p>
      )}
    </div>
  );
});

export default Checkbox;
