// /agent/customers/:id: one customer's details (editable, FR-CUS-01) and every booking they have, newest first.
// "New booking" starts an agent booking with this customer already chosen (FR-BKG-07).
import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useBranches } from '../../lib/useBranches.js';
import { Alert, Badge, Button, Select, Spinner, Table, useToast } from '../../components/ui';
import { formatDay } from '../../lib/format.js';
import StaffNotes from './StaffNotes.jsx';
import { CustomerDialog } from './Customers.jsx';
import { StaffBookingsTable } from './Bookings.jsx';
import { mark, tx } from '../../lib/text.js';

// Head office moves a customer to another branch (its team then sees them), or keeps them for head office only.
function MoveBranch({ customer, branches, onMoved }) {
  const toast = useToast();
  const now = customer.branchId ? String(customer.branchId) : '';
  const [value, setValue] = useState(now);
  const [busy, setBusy] = useState(false);
  async function save() {
    setBusy(true);
    try {
      const r = await api(`/customers/${customer.id}/branch`, { method: 'PUT', body: { branchId: value ? Number(value) : null } });
      toast.success(tx('Branch changed'), r.message);
      onMoved();
    } catch (err) {
      toast.error('Could not change the branch', err.message);
    } finally {
      setBusy(false);
    }
  }
  const options = [
    { value: '', label: tx('Head office only') },
    ...branches.filter((b) => b.active || b.id === customer.branchId).map((b) => ({ value: String(b.id), label: b.name })),
  ];
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Select label={tx('Move to branch')} className="w-64" value={value} onChange={(e) => setValue(e.target.value)} options={options} />
      <Button variant="secondary" disabled={value === now} loading={busy} onClick={save}>{tx('Move customer')}</Button>
    </div>
  );
}

// ENH-07: staff see full passport numbers, as on bookings (lib/passport.js on the server decides).
const SAVED_COLUMNS = [
  { key: 'fullName', header: mark('Name') },
  { key: 'dateOfBirth', header: mark('Date of birth'), render: (t) => formatDay(t.dateOfBirth) },
  { key: 'passportNo', header: mark('Passport'), render: (t) => <span className="tabular-nums">{t.passportNo}</span> },
  { key: 'passportExpiry', header: mark('Passport expiry'), render: (t) => formatDay(t.passportExpiry) },
];

export default function CustomerRecord() {
  const { id } = useParams();
  const toast = useToast();
  const { isSuper, branches } = useBranches();
  const [state, setState] = useState({ loading: true, error: null, customer: null, bookings: [], saved: [] });
  const [editing, setEditing] = useState(false);

  const load = useCallback(() => {
    Promise.all([api(`/customers/${id}`), api(`/bookings?customerId=${id}`), api(`/customers/${id}/saved-travelers`)])
      .then(([c, b, s]) => setState({ loading: false, error: null, customer: c.customer, bookings: b.bookings, saved: s.travelers }))
      .catch((err) => setState({ loading: false, error: err.message, customer: null, bookings: [], saved: [] }));
  }, [id]);
  useEffect(load, [load]);

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label={tx('Loading the customer')} /></div>;
  if (state.error) {
    return <Alert tone="danger" title={tx('We could not show this customer')} action={<Button size="sm" variant="secondary" to="/agent/customers">{tx('Back to customers')}</Button>}>{state.error}</Alert>;
  }

  const c = state.customer;
  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">{tx('Customer')}</p>
          <h1 className="mt-2 text-4xl">{c.fullName}</h1>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" onClick={() => setEditing(true)}>{tx('Edit details')}</Button>
          {c.status !== 'DEACTIVATED' && <Button to={`/agent/bookings/new?customer=${c.id}`}>{tx('New booking')}</Button>}
        </div>
      </header>

      <dl className="grid gap-4 border border-primary-900/10 bg-surface p-6 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">{tx('Email')}</dt>
          <dd className="mt-1 break-all">{c.email}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">{tx('Phone')}</dt>
          <dd className="mt-1 tabular-nums">{c.phone}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">{tx('Online account')}</dt>
          <dd className="mt-1">{c.hasPassword ? <Badge tone="success" icon="✓">{tx('Can log in')}</Badge> : <Badge tone="neutral" icon="–">{tx('No password yet')}</Badge>}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">{tx('Added')}</dt>
          <dd className="mt-1">{new Date(c.createdAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}{c.createdBy ? ` by ${c.createdBy}` : ' online'}</dd>
        </div>
        <div>
          <dt className="text-xs uppercase tracking-[0.2em] text-primary-500">{tx('Branch')}</dt>
          <dd className="mt-1">{c.branch?.name ?? tx('Head office only')}</dd>
        </div>
      </dl>

      {isSuper && <MoveBranch key={c.branchId ?? 'none'} customer={c} branches={branches} onMoved={load} />}

      <StaffNotes key={c.id} customer={c} refresh={load} />
      <section className="space-y-3" aria-labelledby="saved-title">
        <h2 id="saved-title" className="text-2xl">{tx('Saved travelers')}</h2>
        {/* ENH-07 (KAN-112): the people this customer books for. New booking offers them as one-click choices. */}
        <Table
          caption={tx('Saved travelers')}
          columns={SAVED_COLUMNS}
          rows={state.saved}
          empty={tx('No saved travelers. They are added when the customer (or you, in New booking) ticks “Save these travelers for next time”.')}
        />
      </section>
      <section className="space-y-3" aria-labelledby="history-title">
        <h2 id="history-title" className="text-2xl">{tx('Booking history')}</h2>
        <StaffBookingsTable bookings={state.bookings} showCustomer={false} empty={tx('No bookings yet.')} />
      </section>

      {editing && (
        <CustomerDialog
          customer={c}
          onClose={() => setEditing(false)}
          onSaved={(r) => {
            setEditing(false);
            toast.success(tx('Saved'), r.message);
            load();
          }}
        />
      )}
    </div>
  );
}
