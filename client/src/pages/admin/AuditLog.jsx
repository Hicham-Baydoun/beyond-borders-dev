// /admin/audit: the audit log, read only (FR-ADM-02). Search by user, action, record (a booking reference such as
// K7P2QX) and agency dates. There is no edit or delete anywhere: the server and the database refuse both.
import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Input, Select, Table } from '../../components/ui';
import { mark, tx } from '../../lib/text.js';

const ACTIONS = [
  { value: '', label: mark('Every action') },
  { value: 'auth.', label: mark('Logins and passwords') },
  { value: 'booking.', label: mark('Bookings') },
  { value: 'payment.', label: mark('Payments') },
  { value: 'refund.', label: mark('Refunds') },
  { value: 'catalog.', label: mark('Catalog and prices') },
  { value: 'staff.', label: mark('Staff accounts') },
  { value: 'customer.', label: mark('Customer records') },
  { value: 'branch.', label: mark('Branches') },
  { value: 'document.', label: mark('Documents') },
  { value: 'maintenance.', label: mark('Maintenance') },
];

// "booking.status_changed" -> "Booking status changed"; known details in a few words.
const label = (action) => {
  const s = action.replace(/[._]/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
};
function summary(e) {
  const d = e.details ?? {};
  if (d.from && d.to) return `${d.from.toLowerCase()} → ${d.to.toLowerCase()}`;
  if (d.reason) return String(d.reason);
  if (d.method) return `${String(d.method).toLowerCase().replace('_', ' ')}${d.amount ? ` ${d.amount}` : ''}`;
  if (d.action) return String(d.action);
  return '';
}
const ACTOR_TONE = { STAFF: 'primary', CUSTOMER: 'accent', SYSTEM: 'neutral', VISITOR: 'warning' };

const empty = { actor: '', action: '', entityId: '', from: '', to: '' };

export default function AuditLog() {
  const [draft, setDraft] = useState(empty);
  const [filter, setFilter] = useState(empty);
  const [page, setPage] = useState(1);
  const [state, setState] = useState({ loading: true, error: null, entries: [], pages: 1, total: 0 });

  useEffect(() => {
    let live = true;
    const params = new URLSearchParams({ ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)), page: String(page) });
    setState((s) => ({ ...s, loading: true }));
    api(`/admin/audit?${params}`)
      .then((r) => live && setState({ loading: false, error: null, entries: r.entries, pages: r.pages, total: r.total }))
      .catch((err) => live && setState({ loading: false, error: err.message, entries: [], pages: 1, total: 0 }));
    return () => {
      live = false;
    };
  }, [filter, page]);

  const set = (k) => (e) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const search = (e) => {
    e.preventDefault();
    setPage(1);
    setFilter(draft);
  };

  const columns = [
    { key: 'when', header: tx('When'), render: (e) => new Date(e.createdAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' }) },
    { key: 'who', header: tx('User'), render: (e) => <span className="flex items-center gap-2"><Badge tone={ACTOR_TONE[e.actorType] ?? 'neutral'}>{e.actorType.toLowerCase()}</Badge>{e.actorName}</span> },
    { key: 'what', header: tx('Action'), render: (e) => label(e.action) },
    { key: 'record', header: tx('Record'), render: (e) => (e.entityId ? <span><span className="text-primary-500">{e.entity} </span><span className="font-mono">{e.entityId}</span></span> : e.entity) },
    { key: 'details', header: tx('Details'), render: (e) => <span className="block max-w-[18rem] truncate text-primary-600">{summary(e)}</span> },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Administration')}</p>
        <h1 className="mt-2 text-4xl">{tx('Audit log')}</h1>
        <p className="mt-2 max-w-2xl text-primary-600">{tx('Every login, booking change, payment, refund, catalog or price change and staff change, with who did it and when. Entries can never be changed or deleted.')}</p>
      </header>

      <form onSubmit={search} role="search" className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6 lg:items-end">
        <Input label={tx('User')} value={draft.actor} onChange={set('actor')} placeholder={tx('Name or email')} className="lg:col-span-2" />
        <Select label={tx('Action')} value={draft.action} onChange={set('action')} options={ACTIONS} />
        <Input label={tx('Record')} value={draft.entityId} onChange={set('entityId')} placeholder={tx('For example K7P2QX')} />
        <Input label={tx('From')} type="date" value={draft.from} onChange={set('from')} />
        <Input label={tx('To')} type="date" value={draft.to} onChange={set('to')} />
        <div className="flex gap-2 lg:col-span-6">
          <Button type="submit">{tx('Search')}</Button>
          <Button variant="ghost" onClick={() => { setDraft(empty); setFilter(empty); setPage(1); }}>{tx('Clear')}</Button>
        </div>
      </form>

      {state.error ? (
        <Alert tone="danger" title={tx('We could not load the audit log')}>{state.error}</Alert>
      ) : (
        <>
          <Table columns={columns} rows={state.entries} caption={tx('Audit log entries')} empty={state.loading ? tx('Loading…') : tx('No entries match.')} />
          <nav aria-label={tx('Pages')} className="flex flex-wrap items-center justify-between gap-3 text-sm text-primary-600">
            <span>{tx('{{total}} {{value}} · page {{page}} of {{pages}}', { total: state.total, value: state.total === 1 ? tx('entry') : tx('entries'), page, pages: state.pages })}</span>
            <span className="flex gap-2">
              <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>{tx('Newer')}</Button>
              <Button size="sm" variant="secondary" disabled={page >= state.pages} onClick={() => setPage((p) => p + 1)}>{tx('Older')}</Button>
            </span>
          </nav>
        </>
      )}
    </div>
  );
}
