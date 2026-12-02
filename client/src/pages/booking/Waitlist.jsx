// ENH-01 (KAN-106): the waiting list of a full departure, in three places:
// - JoinWaitlistButton on the trip page (customers; visitors log in first),
// - MyWaitlist on My bookings (position, the offer and "Leave the list"),
// - DepartureWaitlist for staff on the departure's rooming-list page (offer places by hand).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { MAX_TRAVELERS } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useAuth } from '../../lib/auth.jsx';
import { formatRange } from '../../lib/format.js';
import { Alert, Badge, Button, EmptyState, Modal, Select, Spinner, Table, useToast } from '../../components/ui';

const when = (iso) =>
  new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const countOptions = Array.from({ length: MAX_TRAVELERS }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

export function JoinWaitlistButton({ departure, travelers = 1 }) {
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
        Join the waiting list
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
      toast.success('You are on the waiting list', r.message);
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
        Join the waiting list
      </Button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title="Join the waiting list" dismissible={!busy}>
          <div className="mt-4 space-y-4">
            <p className="text-sm text-primary-600">
              {formatRange(departure.departureDate, departure.returnDate)} is full. If places come back, the first
              person on the list they fit is emailed, and the places are held for them for 12 hours.
            </p>
            {error && <Alert tone="danger" title={error} />}
            <Select
              label="Travelers"
              className="max-w-[12rem]"
              value={count}
              onChange={(e) => setCount(e.target.value)}
              options={countOptions}
            />
            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
              <Button variant="secondary" onClick={() => setOpen(false)} disabled={busy}>
                Cancel
              </Button>
              <Button onClick={join} loading={busy}>
                Join the list
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </>
  );
}

export function MyWaitlist() {
  const toast = useToast();
  const [entries, setEntries] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const load = () => setAttempt((n) => n + 1);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    api('/waitlist')
      .then((r) => live && setEntries(r?.entries ?? []))
      .catch((err) => live && setError(err.message))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [attempt]);
  if (loading) return <Spinner label="Loading your waiting lists" />;
  // A failed load says so (with a retry) instead of looking like "not on any waiting list".
  if (error) {
    return (
      <Alert
        tone="warning"
        title="We could not load your waiting lists"
        action={
          <Button size="sm" variant="secondary" onClick={load}>
            Try again
          </Button>
        }
      >
        {error}
      </Alert>
    );
  }
  if (!entries.length) {
    return (
      <EmptyState title="You are not on any waiting lists">
        Trips you are waiting for will appear here. To join a waiting list, open a trip with a full departure.
      </EmptyState>
    );
  }
  const leave = async (e) => {
    try {
      const r = await api(`/waitlist/${e.id}`, { method: 'DELETE' });
      toast.success(r.message);
      load();
    } catch (err) {
      toast.error('Not changed', err.message);
    }
  };
  return (
    <section aria-labelledby="waitlist-title" className="space-y-3">
      <h2 id="waitlist-title" className="text-2xl">
        Waiting lists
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
                {e.travelers === 1 ? 'traveler' : 'travelers'}
              </p>
              {e.status === 'OFFERED' ? (
                <p className="mt-1 text-sm font-medium text-accent-700">
                  Places are held for you until {when(e.offerExpiresAt)}.
                </p>
              ) : (
                <p className="mt-1 text-sm text-primary-600">You are number {e.position} on the list.</p>
              )}
            </div>
            <div className="flex shrink-0 gap-2">
              {e.status === 'OFFERED' && (
                <Button size="sm" to={`/book/${e.departureId}?travelers=${e.travelers}`}>
                  Book now
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => leave(e)}>
                Leave the list
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const STATUS = {
  WAITING: ['neutral', 'Waiting'],
  OFFERED: ['warning', 'Offered'],
  BOOKED: ['success', 'Booked'],
  EXPIRED: ['neutral', 'Offer expired'],
  LEFT: ['neutral', 'Left'],
};

export function DepartureWaitlist({ departureId }) {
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
      toast.success('Places offered', r.message);
      load();
    } catch (err) {
      toast.error('Not offered', err.message);
    }
  };
  const columns = [
    { key: 'position', header: '#', render: (e) => e.position ?? '' },
    {
      key: 'customer',
      header: 'Customer',
      render: (e) => (
        <span>
          {e.customer?.fullName}
          <span className="block text-xs text-primary-500">{e.customer?.phone}</span>
        </span>
      ),
    },
    { key: 'travelers', header: 'Travelers', align: 'right', render: (e) => e.travelers },
    {
      key: 'status',
      header: 'Status',
      render: (e) => (
        <Badge tone={STATUS[e.status][0]}>
          {STATUS[e.status][1]}
          {e.status === 'OFFERED' ? ` until ${when(e.offerExpiresAt)}` : ''}
        </Badge>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (e) =>
        e.status === 'WAITING' ? (
          <Button size="sm" variant="secondary" onClick={() => offer(e)}>
            Offer the places
          </Button>
        ) : null,
    },
  ];
  return (
    <section aria-labelledby="dep-waitlist-title" className="space-y-3">
      <h2 id="dep-waitlist-title" className="text-2xl">
        Waiting list
      </h2>
      <p className="text-sm text-primary-600">
        Places that come back are offered automatically in this order. You can also offer them by hand, for example to a
        phone customer.
      </p>
      {state.loading ? (
        <Spinner label="Loading the departure waiting list" />
      ) : state.error ? (
        <Alert
          tone="warning"
          title="We could not load the waiting list"
          action={
            <Button size="sm" variant="secondary" onClick={load}>
              Try again
            </Button>
          }
        >
          {state.error}
        </Alert>
      ) : state.entries.length ? (
        <Table columns={columns} rows={state.entries} caption="Waiting list" />
      ) : (
        <EmptyState title="Nobody is waiting for this departure">
          Travelers will appear here when they join the waiting list from the trip page.
        </EmptyState>
      )}
    </section>
  );
}
