// ENH-01 (KAN-106): the waiting list of a full departure, in three places:
// - JoinWaitlistButton on the trip page (customers; visitors log in first),
// - MyWaitlist on My bookings (position, the offer and "Leave the list"),
// - DepartureWaitlist for staff on the departure's rooming-list page (offer places by hand).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MAX_TRAVELERS } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { formatRange, dateLocale } from '../../lib/format.js';
import { Alert, Badge, Button, EmptyState, Modal, Select, Spinner, Table, useToast } from '../../components/ui';
import { useTranslation } from 'react-i18next';
import { tx } from '../../lib/text.js';

const when = (iso, locale = 'en-GB') =>
  new Date(iso).toLocaleString(locale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const countOptions = Array.from({ length: MAX_TRAVELERS }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

export function JoinWaitlistButton({ departure, travelers = 1 }) {
  const { t } = useTranslation();
  const { user } = useAuth();
  const location = useLocation();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(String(Math.min(Math.max(Number(travelers) || 1, 1), MAX_TRAVELERS)));
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  if (user && user.role !== 'CUSTOMER') return null;
  if (!user) {
    return (
      <Button
        size="sm"
        variant="secondary"
        to={`/login?next=${encodeURIComponent(location.pathname + location.search)}`}
      >
        {t('waitlist.join')}
      </Button>
    );
  }
  const join = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api('/waitlist', {
        method: 'POST',
        body: { departureId: departure.id, travelers: Number(count) },
      });
      toast.success(t('waitlist.changed'), r.message);
      setOpen(false);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button size="sm" variant="secondary" onClick={() => setOpen(true)}>
        {t('waitlist.join')}
      </Button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title={t('waitlist.title')} dismissible={!busy}>
          <div className="mt-4 space-y-4">
            <p className="text-sm text-primary-600">
              {t('waitlist.fullNotice', { range: formatRange(departure.departureDate, departure.returnDate) })}
            </p>
            {error && <Alert tone="danger" title={error} />}
            <Select
              label={t('waitlist.travelers')}
              className="max-w-[12rem]"
              value={count}
              onChange={(e) => setCount(e.target.value)}
              options={countOptions}
            />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
                {t('waitlist.cancel')}
              </Button>
              <Button onClick={join} loading={busy}>
                {t('waitlist.joinList')}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

export function MyWaitlist() {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  // Only the latest load counts: an older one that fails late never hides a newer list.
  const latest = useRef(0);
  const load = useCallback(() => {
    const mine = (latest.current += 1);
    setError(null);
    api('/waitlist')
      .then((r) => {
        if (mine !== latest.current) return;
        setEntries(r?.entries ?? []);
        setError(null);
      })
      .catch((err) => mine === latest.current && setError(err.message))
      .finally(() => mine === latest.current && setLoading(false));
  }, []);
  useEffect(load, [load]);
  const retry = () => {
    setLoading(true);
    load();
  };
  if (loading) return <Spinner label={t('waitlist.loadingMine')} />;
  // A failed load says so (with a retry) instead of looking like "not on any waiting list".
  if (error) {
    return (
      <Alert
        tone="warning"
        title={t('waitlist.loadedError')}
        action={
          <Button size="sm" variant="secondary" onClick={retry}>
            {t('waitlist.retry')}
          </Button>
        }
      >
        {error}
      </Alert>
    );
  }
  if (!entries.length) {
    return (
      <EmptyState title={t('waitlist.emptyTitle')}>{t('waitlist.emptyHint')}</EmptyState>
    );
  }
  const leave = async (e) => {
    try {
      const r = await api(`/waitlist/${e.id}`, { method: 'DELETE' });
      toast.success(r.message);
      load();
    } catch (err) {
      toast.error(t('waitlist.unchanged'), err.message);
    }
  };
  return (
    <section aria-labelledby="waitlist-title" className="space-y-3">
      <h2 id="waitlist-title" className="text-2xl">
        {t('waitlist.heading')}
      </h2>
      <ul className="space-y-3">
        {entries.map((e) => (
          <li
            key={e.id}
            className="flex flex-col gap-3 border border-primary-900/10 bg-surface p-5 sm:flex-row sm:items-center sm:justify-between"
          >
            <div className="min-w-0">
              <p className="font-medium text-primary-900">{e.departure?.package.title}</p>
              <p className="text-sm text-primary-600">
                {e.departure && formatRange(e.departure.departureDate, e.departure.returnDate)} · {e.travelers}{' '}
                {t(e.travelers === 1 ? 'waitlist.traveler' : 'waitlist.travelersPlural')}
              </p>
              {e.status === 'OFFERED' ? (
                <p className="mt-1 text-sm font-medium text-accent-700">
                  {t('waitlist.heldUntil', { date: when(e.offerExpiresAt, dateLocale(i18n.language)) })}
                </p>
              ) : (
                <p className="mt-1 text-sm text-primary-600">{t('waitlist.position', { position: e.position })}</p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              {e.status === 'OFFERED' && (
                <Button to={`/book/${e.departureId}?travelers=${e.travelers}`}>
                  {t('waitlist.bookNow')}
                </Button>
              )}
              <Button variant="ghost" onClick={() => leave(e)}>
                {t('waitlist.leave')}
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function DepartureWaitlist({ departureId }) {
  const { t, i18n } = useTranslation();
  const toast = useToast();
  const [state, setState] = useState({ loading: true, error: null, entries: [] });
  // Only the latest request for the current departure may fill the table (another departure's entries never show).
  const request = useRef(0);
  const load = useCallback(() => {
    const mine = (request.current += 1);
    setState({ loading: true, error: null, entries: [] });
    api(`/departures/${departureId}/waitlist`)
      .then((r) => mine === request.current && setState({ loading: false, error: null, entries: r?.entries ?? [] }))
      .catch((err) => mine === request.current && setState({ loading: false, error: err.message, entries: [] }));
  }, [departureId]);
  useEffect(() => {
    load();
    return () => {
      request.current += 1; // the departure changed or the page closed: ignore what is still on its way
    };
  }, [load]);
  const offer = async (e) => {
    try {
      const r = await api(`/waitlist/${e.id}/offer`, { method: 'POST' });
      toast.success(t('waitlist.offered'), r.message);
      load();
    } catch (err) {
      toast.error(t('waitlist.notOffered'), err.message);
    }
  };
  const columns = [
    { key: 'position', header: '#', render: (e) => e.position ?? '' },
    {
      key: 'customer',
      header: t('waitlist.customer'),
      render: (e) => (
        <span>
          {e.customer?.fullName}
          <span className="block text-xs text-primary-500">{e.customer?.phone}</span>
        </span>
      ),
    },
    { key: 'travelers', header: t('waitlist.travelers'), align: 'right', render: (e) => e.travelers },
    {
      key: 'status',
      header: t('waitlist.status'),
      render: (e) => (
        <Badge tone={{ WAITING: 'neutral', OFFERED: 'warning', BOOKED: 'success', EXPIRED: 'neutral', LEFT: 'neutral' }[e.status]}>
          {t(`waitlist.${({ WAITING: 'waiting', OFFERED: 'offeredStatus', BOOKED: 'booked', EXPIRED: 'expired', LEFT: 'left' })[e.status]}`)}
          {e.status === 'OFFERED' ? ` ${t('waitlist.until', { date: when(e.offerExpiresAt, dateLocale(i18n.language)) })}` : ''}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">{tx('Actions')}</span>,
      align: 'right',
      render: (e) =>
        e.status === 'WAITING' ? (
          <Button size="sm" variant="secondary" onClick={() => offer(e)}>
            {t('waitlist.offer')}
          </Button>
        ) : null,
    },
  ];
  return (
    <section aria-labelledby="dep-waitlist-title" className="space-y-3">
      <h2 id="dep-waitlist-title" className="text-2xl">
        {t('waitlist.staffHeading')}
      </h2>
      <p className="text-sm text-primary-600">
        {t('waitlist.staffIntro')}
      </p>
      {state.loading ? (
        <Spinner label={t('waitlist.loading')} />
      ) : state.error ? (
        <Alert
          tone="warning"
          title={t('waitlist.staffError')}
          action={
            <Button size="sm" variant="secondary" onClick={load}>
              {t('waitlist.retry')}
            </Button>
          }
        >
          {state.error}
        </Alert>
      ) : state.entries.length ? (
        <Table columns={columns} rows={state.entries} caption={t('waitlist.staffHeading')} />
      ) : (
        <EmptyState title={t('waitlist.nobody')}>{t('waitlist.staffEmptyHint')}</EmptyState>
      )}
    </section>
  );
}

