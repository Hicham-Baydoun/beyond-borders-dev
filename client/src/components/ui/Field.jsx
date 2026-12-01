// Form controls with a label, an optional hint and an inline error.
// Every input has a label, and errors are linked with aria-describedby (accessibility rule in KAN-81).
import { forwardRef, useEffect, useId, useRef, useState } from 'react';
import { cx } from './cx.js';

const control = (error) =>
  cx(
    'block w-full rounded-[2px] border bg-surface/70 px-3.5 py-2.5 text-sm text-primary-900 transition',
    'placeholder:text-primary-300 focus:outline-none focus:ring-2 disabled:bg-paper-dark disabled:text-primary-400',
    error
      ? 'border-danger-600 focus:border-danger-600 focus:ring-danger-600/20'
      : 'border-primary-900/25 focus:border-primary-900 focus:ring-primary-900/10',
  );

export function Field({ label, hint, error, required, id, className, children }) {
  const autoId = useId();
  const fieldId = id || autoId;
  const describedBy =
    [hint && !error && `${fieldId}-hint`, error && `${fieldId}-error`].filter(Boolean).join(' ') || undefined;
  return (
    <div className={cx('space-y-1.5', className)}>
      {label && (
        <label htmlFor={fieldId} className="block text-[0.65rem] font-medium uppercase tracking-[0.22em] text-primary-600">
          {label}
          {required && (
            <span className="text-danger-600" aria-hidden="true">
              {' '}*
            </span>
          )}
        </label>
      )}
      {children({ id: fieldId, 'aria-describedby': describedBy, 'aria-invalid': error ? true : undefined, required })}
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
}

const EyeIcon = ({ off }) => (
  <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" />
    <circle cx="12" cy="12" r="3" />
    {off && <path d="M4 4l16 16" />}
  </svg>
);

// revealable (UI-05): an eye button inside a password field switches between hidden and visible text. The password is
// hidden again when the form is sent.
export const Input = forwardRef(function Input({ label, hint, error, required, id, className, revealable, ...props }, ref) {
  const [shown, setShown] = useState(false);
  const box = useRef(null);
  useEffect(() => {
    if (!revealable) return undefined;
    const form = box.current?.closest('form');
    if (!form) return undefined;
    const hide = () => setShown(false);
    form.addEventListener('submit', hide);
    return () => form.removeEventListener('submit', hide);
  }, [revealable]);
  return (
    <Field label={label} hint={hint} error={error} required={required} id={id} className={className}>
      {(a11y) =>
        revealable ? (
          <div ref={box} className="relative">
            <input ref={ref} className={cx(control(error), 'pr-11')} {...a11y} {...props} type={shown ? 'text' : 'password'} />
            <button
              type="button"
              onClick={() => setShown((s) => !s)}
              aria-label={shown ? 'Hide password' : 'Show password'}
              aria-pressed={shown}
              className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-primary-600 hover:text-primary-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-900/30"
            >
              <EyeIcon off={shown} />
            </button>
          </div>
        ) : (
          <input ref={ref} className={control(error)} {...a11y} {...props} />
        )
      }
    </Field>
  );
});

// A checkbox with its label beside it, and an optional description under the label. One place for its size,
// colour and keyboard focus ring (CodeRabbit, PR #64).
export const Checkbox = forwardRef(function Checkbox({ label, description, className, ...props }, ref) {
  return (
    <label className={cx('flex cursor-pointer items-start gap-3 text-sm', props.disabled && 'cursor-default opacity-60', className)}>
      <input
        ref={ref}
        type="checkbox"
        className="mt-0.5 h-4 w-4 shrink-0 accent-primary-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-900"
        {...props}
      />
      <span className="min-w-0">
        {label}
        {description && <span className="mt-0.5 block text-xs text-primary-600">{description}</span>}
      </span>
    </label>
  );
});

// Native date input: works with the keyboard and on phones without an extra library.
export const DatePicker = forwardRef(function DatePicker(props, ref) {
  return <Input ref={ref} type="date" {...props} />;
});

export const Textarea = forwardRef(function Textarea(
  { label, hint, error, required, id, className, rows = 4, ...props },
  ref,
) {
  return (
    <Field label={label} hint={hint} error={error} required={required} id={id} className={className}>
      {(a11y) => <textarea ref={ref} rows={rows} className={control(error)} {...a11y} {...props} />}
    </Field>
  );
});

// options: [{ value, label }]; or pass <option> children.
export const Select = forwardRef(function Select(
  { label, hint, error, required, id, className, options = [], placeholder, children, ...props },
  ref,
) {
  return (
    <Field label={label} hint={hint} error={error} required={required} id={id} className={className}>
      {(a11y) => (
        <select ref={ref} className={cx(control(error), 'pr-9')} {...a11y} {...props}>
          {placeholder && <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
          {children}
        </select>
      )}
    </Field>
  );
});
