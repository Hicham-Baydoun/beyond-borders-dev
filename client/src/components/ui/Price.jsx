// Formats money the same way everywhere a total is shown. Accepts numbers or Prisma Decimal strings.
import { cx } from './cx.js';
import { formatPrice } from '../../lib/price.js';
export { formatPrice, formatNumber } from '../../lib/price.js';

export default function Price({ amount, currency = 'USD', suffix, className }) {
  return (
    <span className={cx('font-semibold tabular-nums', className)}>
      {formatPrice(amount, currency)}
      {suffix && <span className="ml-1 text-xs font-normal text-slate-500">{suffix}</span>}
    </span>
  );
}

