// /search: visitors search trips by destination, dates, budget and group size (FR-SRC-01).
// The URL holds the filters, so a search can be shared, bookmarked and reached from the home page's form.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatRange } from '../../lib/format.js';
import { Alert, Badge, Button, EmptyState, Input, Select, Spinner, formatPrice } from '../../components/ui';
import SaveTripButton from '../../components/SaveTripButton.jsx';
import { useTranslation } from 'react-i18next';
import { formatNumber } from '../../lib/price.js';
import { localizeError } from '../../lib/formErrors.js';
import { destinationPhoto } from '../../data/photos.js';

const FILTERS = ['destination', 'from', 'to', 'maxPrice', 'travelers', 'sort'];
// FR-SRC-02
const byDate = (a, b) => a.departureDate.localeCompare(b.departureDate) || a.title.localeCompare(b.title);
const comparators = {
  date: byDate,
  price_asc: (a, b) => Number(a.pricePerPerson) - Number(b.pricePerPerson) || byDate(a, b),
  price_desc: (a, b) => Number(b.pricePerPerson) - Number(a.pricePerPerson) || byDate(a, b),
  popularity: (a, b) => b.popularity - a.popularity || byDate(a, b),
};
const sortResults = (rows, sort) => [...rows].sort(comparators[sort] ?? byDate);
// The home page sends one "date"; here it is the earliest departure date.
function filtersFrom(params) {
  const f = Object.fromEntries(FILTERS.map((k) => [k, params.get(k) ?? '']));
  if (!f.from && params.get('date')) f.from = params.get('date');
  if (!f.travelers) f.travelers = '1';
  return f;
}

// The heart (ENH-08) sits on the photo, next to the card's link rather than inside it.
function ResultCard({ r, travelers }) {
  const { t } = useTranslation();
  const photoSrc = r.photoUrl || destinationPhoto(r.destination)?.src;
  return (
    <div className="relative flex">
      <Link
        to={`/packages/${r.packageId}?departure=${r.departureId}&travelers=${travelers}`}
        className="group flex w-full flex-col overflow-hidden border border-primary-900/10 bg-surface transition-colors hover:border-accent-600/50"
      >
        <div className="aspect-[16/9] bg-primary-100">
          {photoSrc ? (
            <img src={photoSrc} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
          ) : (
            <div className="flex h-full items-center justify-center text-4xl text-primary-300" aria-hidden="true">✈</div>
          )}
        </div>
        <div className="flex flex-1 flex-col gap-2 p-5">
          <p className="eyebrow text-accent-700">{r.destination}, {r.country}</p>
          <h2 className="font-display text-2xl text-primary-900">{r.title}</h2>
          <p className="text-sm text-primary-600">
            {formatRange(r.departureDate, r.returnDate)} · {r.durationDays} {t('searchPage.days')}
          </p>
          <div className="mt-auto flex items-end justify-between gap-3 pt-3">
            <p>
              {r.oldPrice && <span className="me-2 text-sm text-primary-500 line-through">{formatPrice(r.oldPrice)}</span>}
              <span className="font-sans text-2xl font-semibold tabular-nums text-primary-900">{formatPrice(r.pricePerPerson)}</span>
              <span className="ms-1 text-xs text-primary-500">{t('searchPage.perPerson')}</span>
            </p>
            <Badge tone={r.placesLeft <= 5 ? 'warning' : 'neutral'}>
              {formatNumber(r.placesLeft)} {r.placesLeft === 1 ? t('searchPage.place') : t('searchPage.places')} {t('searchPage.left')}
            </Badge>
          </div>
        </div>
      </Link>
      <SaveTripButton packageId={r.packageId} title={r.title} tone="overlay" className="absolute end-3 top-3" />
    </div>
  );
}

export default function Search() {
  const { t } = useTranslation();
  const [params, setParams] = useSearchParams();
  const applied = filtersFrom(params);
  const [form, setForm] = useState(applied);
  const [state, setState] = useState({ loading: true, error: null, results: [] });
  // The sort is applied here to the results already loaded, so changing it doesn't search again.
  const query = new URLSearchParams(Object.entries(applied).filter(([k, v]) => v && k !== 'sort')).toString();
  const results = sortResults(state.results, applied.sort || 'date');
  const sortOptions = [
    { value: 'date', label: t('searchPage.soonest') },
    { value: 'price_asc', label: t('searchPage.lowest') },
    { value: 'price_desc', label: t('searchPage.highest') },
    { value: 'popularity', label: t('searchPage.popular') },
  ];
  const travelerOptions = Array.from({ length: 9 }, (_, i) => ({ value: String(i + 1), label: t('travelerCount', { count: i + 1 }) }));

  useEffect(() => {
    let live = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    api(`/search?${query}`)
      .then((r) => live && setState({ loading: false, error: null, results: r.results }))
      .catch((err) => live && setState({ loading: false, error: err.message, results: [] }));
    return () => {
      live = false;
    };
  }, [query]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const submit = (e) => {
    e.preventDefault();
    setParams(Object.fromEntries(Object.entries(form).filter(([, v]) => v)));
  };

  return (
    <div className="space-y-10">
      <header>
        <p className="eyebrow text-accent-700">{t('searchPage.board')}</p>
        <h1 className="mt-2 text-4xl sm:text-5xl">{t('searchPage.title')}</h1>
        <p className="mt-3 max-w-xl text-primary-600">{t('searchPage.intro')}</p>
      </header>

      <form onSubmit={submit} role="search" aria-label={t('home.searchTrips')} className="grid gap-4 border border-primary-900/10 bg-surface p-5 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
        <Input className="lg:col-span-2" label={t('searchPage.where')} placeholder={t('searchPage.cityCountry')} value={form.destination} onChange={set('destination')} />
        <Input label={t('searchPage.leavingFrom')} type="date" value={form.from} onChange={set('from')} />
        <Input label={t('searchPage.leavingBy')} type="date" value={form.to} onChange={set('to')} />
        <Input label={t('searchPage.budget')} type="number" min="1" inputMode="numeric" value={form.maxPrice} onChange={set('maxPrice')} />
        <Select label={t('searchPage.travelers')} options={travelerOptions} value={form.travelers} onChange={set('travelers')} />
        <div className="sm:col-span-2 lg:col-span-6 lg:flex lg:justify-end">
          <Button type="submit" className="w-full lg:w-auto">{t('searchPage.search')}</Button>
        </div>
      </form>

      {state.loading ? (
        <div className="flex justify-center py-12"><Spinner label={t('searchPage.looking')} /></div>
      ) : state.error ? (
        <Alert tone="danger" title={t('searchPage.failed')}>{localizeError(state.error, t)}</Alert>
      ) : state.results.length === 0 ? (
        <EmptyState title={t('searchPage.noMatch')}>{t('searchPage.changeFilters')}</EmptyState>
      ) : (
        <section aria-label={t('searchPage.results')}>
          <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
            <p className="text-sm text-primary-600">
              {formatNumber(state.results.length)} {state.results.length === 1 ? t('searchPage.departure') : t('searchPage.departures')}
            </p>
            <Select
              label={t('searchPage.sort')}
              className="w-56"
              value={applied.sort || 'date'}
              options={sortOptions}
              onChange={(e) => {
                const next = new URLSearchParams(params);
                next.set('sort', e.target.value);
                setParams(next);
              }}
            />
          </div>
          <div className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {results.map((r) => <ResultCard key={r.departureId} r={r} travelers={applied.travelers} />)}
          </div>
        </section>
      )}
    </div>
  );
}

