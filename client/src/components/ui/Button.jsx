// Primary, accent, secondary, ghost, danger and overlay buttons; size "icon" for a round icon-only button.
// `loading` disables the button so a form cannot be sent twice. Pass `to` to render a router link.
import { forwardRef } from 'react';
import { Link } from 'react-router-dom';
import Spinner from './Spinner.jsx';
import { cx } from './cx.js';
import { tx } from '../../lib/text.js';

const variants = {
  primary: 'bg-primary-900 text-paper hover:bg-primary-800 active:bg-primary-950',
  // accent-700 and darker keep white text above 4.5:1 contrast (WCAG AA).
  accent: 'bg-accent-700 text-paper hover:bg-accent-800 active:bg-accent-900',
  secondary: 'bg-transparent text-primary-900 ring-1 ring-inset ring-primary-900/40 hover:bg-primary-900 hover:text-paper',
  ghost: 'text-primary-900 hover:bg-primary-900/5',
  danger: 'bg-danger-600 text-white hover:bg-danger-700 shadow-sm',
  // On a photo: a white disc that stays readable on any picture.
  overlay: 'bg-paper/90 text-primary-900 shadow-sm backdrop-blur hover:bg-paper',
};
const sizes = {
  sm: 'min-h-9 px-4 text-[0.7rem] rounded-[2px]',
  md: 'min-h-11 px-5 text-xs rounded-[2px]', // 44 px touch target (KAN-84)
  lg: 'min-h-12 px-7 text-[0.8rem] rounded-[2px]',
  // A round 44 px button holding only an icon (give it an aria-label), e.g. the heart that saves a trip.
  icon: 'h-11 w-11 shrink-0 rounded-full',
};

const Button = forwardRef(function Button(
  { variant = 'primary', size = 'md', loading = false, disabled, to, className, children, type = 'button', ...props },
  ref,
) {
  const classes = cx(
    'inline-flex items-center justify-center gap-2 font-medium uppercase tracking-[0.14em] transition-colors',
    'disabled:cursor-not-allowed disabled:opacity-60',
    variants[variant],
    sizes[size],
    className,
  );
  if (to) {
    return (
      <Link ref={ref} to={to} className={classes} {...props}>
        {children}
      </Link>
    );
  }
  // href: a plain link outside the React app, for example a file download from the API.
  if (props.href) {
    return (
      <a ref={ref} className={classes} {...props}>
        {children}
      </a>
    );
  }
  return (
    <button
      ref={ref}
      type={type}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading && <Spinner label={tx('Please wait')} />}
      {children}
    </button>
  );
});

export default Button;
