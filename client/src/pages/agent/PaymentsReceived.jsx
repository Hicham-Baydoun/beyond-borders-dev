// /agent/payments/received ("Payments"): money received, newest first, filtered by card or cash. A card shows only
// its brand and last 4 digits. Cash taken with a code from a "Cash to collect" alert lands here once the customer's
// booking is confirmed. Branch staff see their bookings' payments and the cash taken at their counter; a super admin
// sees every branch and can pick one. Refunds have their own page.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { branchFilterOptions, useBranches } from '../../lib/useBranches.js';
import { Alert, Badge, Button, Select, Table, formatPrice } from '../../components/ui';
import { methodLabel, paymentDetail } from '../booking/BookingActions.jsx';

const FILTERS = [
  { value: '', label: 'All' },
  { value: 'CARD', label: 'Card' },
  { value: 'CASH', label: 'Cash' },
];
const METHOD_TONE = { CARD: 'primary', CASH: 'success', BANK_TRANSFER: 'neutral' };
const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export default function PaymentsReceived() {
  const { isSuper, branches } = useBranches();
  const [filters, setFilters] = useState({ method: '', branchId: '', page: 1 });
  const [state, setState] = useState({ loading: true, error: null, payments: [], count: 0, total: '0.00', pageSize: 50 });
  // A new filter starts again at the newest page.
  const filter = (change) => setFilters((f) => ({ ...f, ...change, page: 1 }));

  useEffect(() => {
    // Only the answer for the filters on screen counts: an older, slower request is ignored when it arrives.
    let current = true;
    const { method, branchId, page } = filters;
    const query = new URLSearchParams({ ...(method && { method }), ...(branchId && { branchId }), ...(page > 1 && { page: String(page) }) }).toString();
    setState((s) => ({ ...s, loading: true }));
    api(`/payments${query ? `?${query}` : ''}`)
      .then((r) => current && setState({ loading: false, error: null, payments: r.payments, count: r.count, total: r.total, pageSize: r.pageSize }))
      .catch((err) => current && setState({ loading: false, error: err.message, payments: [], count: 0, total: '0.00', pageSize: 50 }));
    return () => {
      current = false;
    };
  }, [filters]);

  const { method, branchId, page } = filters;
  const pages = Math.max(1, Math.ceil(state.count / state.pageSize));
  const from = (page - 1) * state.pageSize + 1;
  const columns = [
    { key: 'when', header: 'Received', render: (p) => <span className="whitespace-nowrap">{when.format(new Date(p.paidOn))}</span> },
    {
      key: 'ref',
      header: 'Booking',
      render: (p) =>
        p.booking ? (
          <Link className="font-mono font-semibold underline-offset-2 hover:underline" to={`/agent/bookings/${p.booking.reference}`}>
            {p.booking.reference}
          </Link>
        ) : (
          '—'
        ),
    },
    { key: 'customer', header: 'Customer', render: (p) => p.booking?.customerName ?? '—' },
    { key: 'branch', header: 'Branch', render: (p) => p.branchName ?? 'Online' },
    { key: 'method', header: 'Method', render: (p) => <Badge tone={METHOD_TONE[p.method] ?? 'neutral'}>{methodLabel(p.method)}</Badge> },
    { key: 'detail', header: 'Card or receipt', render: (p) => <span className="whitespace-nowrap font-mono text-xs">{paymentDetail(p)}</span> },
    { key: 'by', header: 'Recorded by', render: (p) => p.recordedBy ?? (p.method === 'CARD' ? 'Customer, online' : '—') },
    { key: 'amount', header: 'Amount', align: 'right', render: (p) => <span className="tabular-nums">{formatPrice(p.amount)}</span> },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">Front desk</p>
        <h1 className="mt-2 text-4xl">Payments</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          Money received for bookings, newest first. Cards show only their last 4 digits. Customers waiting to pay cash at the counter are in Alerts; once the code is typed, their payment
          shows here.
        </p>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div role="group" aria-label="Show payments" className="flex gap-2">
          {FILTERS.map((f) => (
            <Button key={f.value || 'all'} size="sm" variant={method === f.value ? 'primary' : 'secondary'} aria-pressed={method === f.value} onClick={() => filter({ method: f.value })}>
              {f.label}
            </Button>
          ))}
        </div>
        {isSuper && <Select label="Branch" className="w-56" value={branchId} onChange={(e) => filter({ branchId: e.target.value })} options={branchFilterOptions(branches)} />}
      </div>

      {state.error ? (
        <Alert tone="danger" title="We could not load the payments">{state.error}</Alert>
      ) : (
        <>
          {state.count > 0 && (
            <p className="text-sm text-primary-600" aria-live="polite">
              {state.count} {state.count === 1 ? 'payment' : 'payments'}, <strong className="tabular-nums text-primary-900">{formatPrice(state.total)}</strong> in total
              {pages > 1 && ` · showing ${from}–${from + state.payments.length - 1}`}
            </p>
          )}
          <Table columns={columns} rows={state.payments} caption="Payments received" empty={state.loading ? 'Loading…' : 'No payments yet.'} />
          {pages > 1 && (
            <nav aria-label="Pages" className="flex items-center justify-end gap-3">
              <Button size="sm" variant="secondary" disabled={page === 1 || state.loading} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}>
                Newer
              </Button>
              <span className="text-sm tabular-nums text-primary-600">
                Page {page} of {pages}
              </span>
              <Button size="sm" variant="secondary" disabled={page >= pages || state.loading} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}>
                Older
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
