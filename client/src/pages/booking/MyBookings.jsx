// /my-bookings: every booking of the logged-in customer, newest first, in every status (FR-BKG-05, FR-CUS-03).
// Each card opens the booking page, where the customer pays, changes travelers or cancels.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { MyWaitlist } from './Waitlist.jsx';
import { api } from '../../lib/api.js';
import { formatRange } from '../../lib/format.js';
import { Alert, BookingStatusBadge, Button, EmptyState, Spinner, formatPrice } from '../../components/ui';
import { useTranslation } from 'react-i18next';

const FILTERS = [
  { key: 'all' },
  { key: 'upcoming' },
  { key: 'past' },
  { key: 'cancelled' },
];
const today = () => new Date().toISOString().slice(0, 10);
const matches = {
  all: () => true,
  upcoming: (b) => ['PENDING', 'CONFIRMED'].includes(b.status) && b.departure?.departureDate >= today(),
  past: (b) => b.status === 'COMPLETED' || (b.status === 'CONFIRMED' && b.departure?.departureDate < today()),
  cancelled: (b) => ['CANCELLED', 'REFUNDED', 'EXPIRED'].includes(b.status),
};

function BookingCard({ b, t }) {
  const d = b.departure;
  return (
    <li>
      <Link
        to={`/bookings/${b.reference}`}
        className="flex flex-col gap-3 border border-primary-900/10 bg-surface p-5 transition hover:border-primary-900/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-900/30 sm:flex-row sm:items-center sm:justify-between"
      >
        <div className="min-w-0">
          <p className="eyebrow text-accent-700">{t('bookingsPage.booking', { reference: b.reference })}</p>
          <p className="mt-1 truncate font-display text-xl text-primary-900">{d?.package.title ?? t('bookingsPage.trip')}</p>
          {d && (
            <p className="text-sm text-primary-600">
              {d.package.destination.name} · {formatRange(d.departureDate, d.returnDate)} · {b.travelers} {t(b.travelers === 1 ? 'bookingsPage.traveler' : 'bookingsPage.travelers')}
            </p>
          )}
        </div>
        <div className="flex items-center gap-4 sm:flex-col sm:items-end sm:gap-1">
          <BookingStatusBadge status={b.status} />
          <span className="font-sans text-lg font-semibold tabular-nums">{formatPrice(b.totalPrice)}</span>
        </div>
      </Link>
    </li>
  );
}

export default function MyBookings() {
  const { t } = useTranslation();
  const [state, setState] = useState({ loading: true, error: null, bookings: [] });
  const [filter, setFilter] = useState('all');

  useEffect(() => {
    api('/bookings')
      .then((r) => setState({ loading: false, error: null, bookings: r.bookings }))
      .catch((err) => setState({ loading: false, error: err.message, bookings: [] }));
  }, []);

  const shown = state.bookings.filter(matches[filter]);
  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{t('bookingsPage.eyebrow')}</p>
        <h1 className="mt-2 text-4xl">{t('bookingsPage.title')}</h1>
      </header>

      <MyWaitlist />
      {state.loading && <div className="flex justify-center py-16"><Spinner label={t('bookingsPage.loading')} /></div>}
      {state.error && <Alert tone="danger" title={t('bookingsPage.error')}>{state.error}</Alert>}

      {!state.loading && !state.error && state.bookings.length === 0 && (
        <EmptyState title={t('bookingsPage.none')} action={<Button to="/search">{t('bookingsPage.explore')}</Button>}>
          {t('bookingsPage.empty')}
        </EmptyState>
      )}

      {state.bookings.length > 0 && (
        <>
          <div role="group" aria-label={t('bookingsPage.filterLabel')} className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <Button key={f.key} size="sm" variant={filter === f.key ? 'primary' : 'secondary'} aria-pressed={filter === f.key} onClick={() => setFilter(f.key)}>
                {t(`bookingsPage.${f.key}`)}
              </Button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="text-primary-600">{t('bookingsPage.noFiltered')}</p>
          ) : (
            <ul className="space-y-3">{shown.map((b) => <BookingCard key={b.reference} b={b} t={t} />)}</ul>
          )}
        </>
      )}
    </div>
  );
}

