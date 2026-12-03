// /agent/departures/:id/rooming-list (ENH-03, KAN-108): every confirmed traveler of a departure grouped by room,
// for the hotel. Names, dates of birth and age groups only; exported to CSV to send to the hotel.
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { PRICE_CATEGORY_LABEL } from '@bb/shared';
import { api } from '../../lib/api.js';
import { formatDay, formatRange } from '../../lib/format.js';
import { Alert, Button, EmptyState, Spinner, Table } from '../../components/ui';
import { DepartureWaitlist } from '../booking/Waitlist.jsx';
import { tx } from '../../lib/text.js';

export default function RoomingList() {
  const { id } = useParams();
  const [state, setState] = useState({ loading: true, error: null, list: null });
  const [attempt, setAttempt] = useState(0);

  // A new departure shows "loading" at once, and an older request that finishes late is ignored, so the list on
  // screen and its CSV export are always the same departure.
  useEffect(() => {
    let live = true;
    setState({ loading: true, error: null, list: null });
    api(`/departures/${id}/rooming-list`)
      .then((list) => live && setState({ loading: false, error: null, list }))
      .catch((err) => live && setState({ loading: false, error: err.message, list: null }));
    return () => {
      live = false;
    };
  }, [id, attempt]);

  if (state.loading)
    return (
      <div className="flex justify-center py-16">
        <Spinner label={tx('Loading the rooming list')} />
      </div>
    );
  if (state.error)
    return (
      <Alert
        tone="danger"
        title={tx('We could not show the rooming list')}
        action={
          <Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
            {tx('Try again')}
          </Button>
        }
      >
        {state.error}
      </Alert>
    );

  if (!state.list?.departure)
    return (
      <EmptyState title={tx('No rooming list available')}>
        {tx('Travelers and their rooms will appear here when bookings for this departure are confirmed.')}
      </EmptyState>
    );

  const { departure: d, rooms, totals } = state.list;
  const columns = [
    {
      key: 'room',
      header: tx('Room'),
      render: (r) => (
        <span className="font-medium text-primary-900">{r.roomNo ? `${r.roomNo}, ${r.roomLabel}` : r.roomLabel}</span>
      ),
    },
    { key: 'reference', header: tx('Booking'), render: (r) => <span className="font-mono">{r.reference}</span> },
    {
      key: 'travelers',
      header: tx('Travelers'),
      render: (r) => (
        <ul className="space-y-0.5">
          {r.travelers.map((t) => (
            <li key={`${t.fullName}-${t.dateOfBirth}`}>
              {t.fullName}{' '}
              <span className="text-xs text-primary-500">
                · {formatDay(t.dateOfBirth)} · {PRICE_CATEGORY_LABEL[t.ageGroup]}
              </span>
            </li>
          ))}
        </ul>
      ),
    },
    { key: 'customer', header: tx('Booked by'), render: (r) => r.customer },
  ];

  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow text-accent-700">{tx('Rooming list')}</p>
          <h1 className="mt-2 text-4xl">{d.package.title}</h1>
          <p className="mt-2 text-primary-600">
            {d.package.destination.name} · {formatRange(d.departureDate, d.returnDate)}
          </p>
        </div>
        <Button variant="secondary" href={`/api/v1/departures/${id}/rooming-list?format=csv`} download>
          {tx('Export CSV')}
        </Button>
      </header>

      <p className="text-sm text-primary-600">
        {tx('{{travelers}} {{value}} · {{double}} double · {{twin}} twin · {{single}} single. Confirmed bookings only; cancelled and unpaid bookings are not listed.', { travelers: totals.travelers, value: totals.travelers === 1 ? tx('traveler') : tx('travelers'), double: totals.double, twin: totals.twin, single: totals.single })}
      </p>

      {rooms.length ? (
        <Table
          columns={columns}
          rows={rooms.map((r) => ({ ...r, id: `${r.reference}-${r.roomNo ?? 0}` }))}
          caption={tx('Rooms')}
        />
      ) : (
        <EmptyState title={tx('No rooms yet')}>
          {tx('Travelers and their rooms will appear here when bookings for this departure are confirmed.')}
        </EmptyState>
      )}

      <DepartureWaitlist departureId={id} />
    </div>
  );
}
