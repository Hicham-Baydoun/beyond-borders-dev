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
import { mark, tx } from '../../lib/text.js';

const FILTERS = [
  { value: '', label: mark('All') },
  { value: 'CARD', label: mark('Card') },
  { value: 'CASH', label: mark('Cash') },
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
    { key: 'when', header: tx('Received'), render: (p) => <span className="whitespace-nowrap">{when.format(new Date(p.paidOn))}</span> },
    {
      key: 'ref',
      header: tx('Booking'),
      render: (p) =>
        p.booking ? (
          <Link className="font-mono font-semibold underline-offset-2 hover:underline" to={`/agent/bookings/${p.booking.reference}`}>
            {p.booking.reference}
          </Link>
        ) : (
          '—'
        ),
    },
    { key: 'customer', header: tx('Customer'), render: (p) => p.booking?.customerName ?? '—' },
    { key: 'branch', header: tx('Branch'), render: (p) => p.branchName ?? tx('Online') },
    { key: 'method', header: tx('Method'), render: (p) => <Badge tone={METHOD_TONE[p.method] ?? 'neutral'}>{methodLabel(p.method)}</Badge> },
    { key: 'detail', header: tx('Card or receipt'), render: (p) => <span className="whitespace-nowrap font-mono text-xs">{paymentDetail(p)}</span> },
    { key: 'by', header: tx('Recorded by'), render: (p) => p.recordedBy ?? (p.method === 'CARD' ? tx('Customer, online') : '—') },
    { key: 'amount', header: tx('Amount'), align: 'right', render: (p) => <span className="tabular-nums">{formatPrice(p.amount)}</span> },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Front desk')}</p>
        <h1 className="mt-2 text-4xl">{tx('Payments')}</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          {tx('Money received for bookings, newest first. Cards show only their last 4 digits. Customers waiting to pay cash at the counter are in Alerts; once the code is typed, their payment shows here.')}
        </p>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div role="group" aria-label={tx('Show payments')} className="flex gap-2">
          {FILTERS.map((f) => (
            <Button key={f.value || 'all'} size="sm" variant={method === f.value ? 'primary' : 'secondary'} aria-pressed={method === f.value} onClick={() => filter({ method: f.value })}>
              {tx(f.label)}
            </Button>
          ))}
        </div>
        {isSuper && <Select label={tx('Branch')} className="w-56" value={branchId} onChange={(e) => filter({ branchId: e.target.value })} options={branchFilterOptions(branches)} />}
      </div>

      {state.error ? (
        <Alert tone="danger" title={tx('We could not load the payments')}>{state.error}</Alert>
      ) : (
        <>
          {state.count > 0 && (
            <p className="text-sm text-primary-600" aria-live="polite">
              {state.count} {state.count === 1 ? tx('payment') : tx('payments')}, <strong className="tabular-nums text-primary-900">{formatPrice(state.total)}</strong> {tx('in total{{value}}', { value: pages > 1 && tx(' · showing {{from}}–{{value}}', { from, value: from + state.payments.length - 1 }) })}
            </p>
          )}
          <Table columns={columns} rows={state.payments} caption={tx('Payments received')} empty={state.loading ? tx('Loading…') : tx('No payments yet.')} />
          {pages > 1 && (
            <nav aria-label={tx('Pages')} className="flex items-center justify-end gap-3">
              <Button size="sm" variant="secondary" disabled={page === 1 || state.loading} onClick={() => setFilters((f) => ({ ...f, page: f.page - 1 }))}>
                {tx('Newer')}
              </Button>
              <span className="text-sm tabular-nums text-primary-600">
                {tx('Page {{page}} of {{pages}}', { page, pages })}
              </span>
              <Button size="sm" variant="secondary" disabled={page >= pages || state.loading} onClick={() => setFilters((f) => ({ ...f, page: f.page + 1 }))}>
                {tx('Older')}
              </Button>
            </nav>
          )}
        </>
      )}
    </div>
  );
}
