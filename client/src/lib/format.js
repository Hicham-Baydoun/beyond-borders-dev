// Calendar dates from the API ('YYYY-MM-DD', no time zone) shown the same for everyone.
// Kept free of React so it can be tested with node:test.

// The page language as a locale for dates: Arabic, or British English ("12 Jun 2027"). Plain 'en' would give
// American dates ("Jun 12, 2027") and 12-hour times everywhere, staff pages included.
export const dateLocale = (lang) => (lang && lang.startsWith('ar') ? 'ar' : 'en-GB');
const activeLocale = () => dateLocale(typeof document === 'undefined' ? '' : document.documentElement.lang);
const fmt = (locale, opts) => new Intl.DateTimeFormat(locale, { timeZone: 'UTC', ...opts });

const asDate = (iso) => new Date(`${iso}T00:00:00Z`);

// "12 Jun 2027"
export const formatDay = (iso, locale = activeLocale()) => fmt(locale, { day: 'numeric', month: 'short', year: 'numeric' }).format(asDate(iso));

// "Sat, 12 Jun 2027"
export const formatWeekday = (iso, locale = activeLocale()) => fmt(locale, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }).format(asDate(iso));

// "12 Jun to 16 Jun 2027", or across years "28 Dec 2027 to 3 Jan 2028"
export function formatRange(from, to, locale = activeLocale()) {
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  const shortDay = (date) => fmt(locale, { day: 'numeric', month: 'short' }).format(asDate(date));
  return `${sameYear ? shortDay(from) : formatDay(from, locale)} ${locale.startsWith('ar') ? 'إلى' : 'to'} ${formatDay(to, locale)}`;
}

// Whole nights between two calendar dates.
export const nightsBetween = (from, to) => Math.round((asDate(to) - asDate(from)) / 86_400_000);

