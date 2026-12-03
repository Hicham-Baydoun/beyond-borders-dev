// /agent/bookings: every booking, newest first. Search by booking reference or by the customer's name, email or
// phone, and filter by status. A row opens the booking, where the agent records payments, changes or cancels.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { branchFilterOptions, useBranches } from '../../lib/useBranches.js';
import { formatDay } from '../../lib/format.js';
import { Alert, BookingStatusBadge, Button, Input, Select, Table, formatPrice } from '../../components/ui';
import { mark, tx } from '../../lib/text.js';

const STATUS_OPTIONS = [
  { value: '', label: mark('Every status') },
  { value: 'PENDING', label: mark('Held (waiting for payment)') },
  { value: 'CONFIRMED', label: mark('Confirmed') },
  { value: 'CANCELLED', label: mark('Cancelled') },
  { value: 'REFUNDED', label: mark('Refunded') },
  { value: 'EXPIRED', label: mark('Expired') },
  { value: 'COMPLETED', label: mark('Completed') },
];

// Shared with the customer record page (which hides the customer column).
export function StaffBookingsTable({ bookings, showCustomer = true, empty = tx('No bookings found.') }) {
  const columns = [
    { key: 'ref', header: tx('Reference'), render: (b) => <Link className="font-mono font-semibold text-primary-900 underline-offset-2 hover:underline" to={`/agent/bookings/${b.reference}`}>{b.reference}</Link> },
    ...(showCustomer ? [{ key: 'customer', header: tx('Customer'), render: (b) => b.customer?.fullName ?? '—' }] : []),
    { key: 'trip', header: tx('Trip'), render: (b) => <span className="block max-w-[16rem] truncate">{b.departure?.package.title ?? '—'}</span> },
    { key: 'date', header: tx('Departs'), render: (b) => (b.departure ? formatDay(b.departure.departureDate) : '—') },
    { key: 'travelers', header: tx('Travelers'), align: 'right', render: (b) => b.travelers },
    { key: 'channel', header: tx('Booked'), render: (b) => (b.channel === 'AGENT' ? tx('By {{value}}', { value: b.createdBy ?? tx('agent') }) : tx('Online')) },
    { key: 'branch', header: tx('Branch'), render: (b) => b.branch?.name ?? tx('Online') },
    { key: 'status', header: tx('Status'), render: (b) => <BookingStatusBadge status={b.status} /> },
    { key: 'total', header: tx('Total'), align: 'right', render: (b) => <span className="tabular-nums">{formatPrice(b.totalPrice)}</span> },
  ];
  return <Table columns={columns} rows={bookings} rowKey="reference" caption={tx('Bookings')} empty={empty} />;
}

export default function Bookings() {
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [branchId, setBranchId] = useState('');
  const { isSuper, branches } = useBranches();
  const [state, setState] = useState({ loading: true, error: null, bookings: [] });

  useEffect(() => {
    let live = true;
    const params = new URLSearchParams({ ...(q.trim() && { q: q.trim() }), ...(status && { status }), ...(branchId && { branchId }) });
    const t = setTimeout(() => {
      api(`/bookings?${params}`)
        .then((r) => live && setState({ loading: false, error: null, bookings: r.bookings }))
        .catch((err) => live && setState({ loading: false, error: err.message, bookings: [] }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q, status, branchId]);

  return (
    <div className="space-y-6">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">{tx('Front desk')}</p>
          <h1 className="mt-2 text-4xl">{tx('Bookings')}</h1>
        </div>
        <Button to="/agent/bookings/new">{tx('New booking')}</Button>
      </header>

      <form role="search" onSubmit={(e) => e.preventDefault()} className={`grid gap-4 ${isSuper ? 'sm:grid-cols-[2fr_1fr_1fr]' : 'sm:grid-cols-[2fr_1fr]'}`}>
        <Input label={tx('Search')} type="search" autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={tx('Reference, or customer name, email or phone')} />
        <Select label={tx('Status')} value={status} onChange={(e) => setStatus(e.target.value)} options={STATUS_OPTIONS} />
        {isSuper && <Select label={tx('Branch')} value={branchId} onChange={(e) => setBranchId(e.target.value)} options={branchFilterOptions(branches)} />}
      </form>

      {state.error ? (
        <Alert tone="danger" title={tx('We could not load the bookings')}>{state.error}</Alert>
      ) : (
        <StaffBookingsTable bookings={state.bookings} empty={state.loading ? tx('Loading…') : tx('No bookings found.')} />
      )}
    </div>
  );
}
