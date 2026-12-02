// Money presentation follows the active document language while keeping currency codes explicit.
const activeLocale = () => (typeof document === 'undefined' ? 'en-US' : document.documentElement.lang || 'en-US');
const numberLocale = (locale) => (locale === 'ar' ? 'ar-u-nu-arab' : locale);

export const formatNumber = (value, locale = activeLocale()) => new Intl.NumberFormat(numberLocale(locale)).format(value);

export function formatPrice(amount, currency = 'USD', locale = activeLocale()) {
  const value = typeof amount === 'string' ? Number(amount) : amount;
  if (value == null || Number.isNaN(value)) return '-';
  return new Intl.NumberFormat(numberLocale(locale), {
    style: 'currency',
    currency,
    minimumFractionDigits: Number.isInteger(value) ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(value);
}

