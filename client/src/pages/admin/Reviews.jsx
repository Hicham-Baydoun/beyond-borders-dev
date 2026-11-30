// /admin/reviews: hide inappropriate reviews (FR-REV-02, KAN-61). Hidden, never deleted: a hidden review leaves the
// trip page and its average, and can be shown again. Every change is in the audit log.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Select, Table, useToast } from '../../components/ui';
import { Stars } from '../booking/Review.jsx';

const FILTERS = [
  { value: '', label: 'All reviews' },
  { value: 'false', label: 'Visible' },
  { value: 'true', label: 'Hidden' },
];
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function Reviews() {
  const toast = useToast();
  const [hidden, setHidden] = useState('');
  const [state, setState] = useState({ loading: true, error: null, reviews: [] });
  const [busy, setBusy] = useState(null);

  const load = useCallback(() => {
    api(`/admin/reviews${hidden ? `?hidden=${hidden}` : ''}`)
      .then((r) => setState({ loading: false, error: null, reviews: r.reviews }))
      .catch((err) => setState({ loading: false, error: err.message, reviews: [] }));
  }, [hidden]);
  useEffect(load, [load]);

  const toggle = async (review) => {
    setBusy(review.id);
    try {
      const r = await api(`/reviews/${review.id}`, { method: 'PATCH', body: { hidden: !review.hidden } });
      toast.success(r.message);
      load();
    } catch (err) {
      toast.error('Not changed', err.message);
    } finally {
      setBusy(null);
    }
  };

  const columns = [
    { key: 'date', header: 'Date', render: (r) => <span className="whitespace-nowrap">{day.format(new Date(r.createdAt))}</span> },
    { key: 'trip', header: 'Trip', render: (r) => <Link className="font-medium text-primary-900 underline-offset-2 hover:underline" to={`/packages/${r.packageId}`}>{r.packageTitle}</Link> },
    {
      key: 'customer',
      header: 'Customer',
      render: (r) => (
        <span>
          {r.customerName}
          <Link className="block font-mono text-xs text-primary-600 underline-offset-2 hover:underline" to={`/agent/bookings/${r.reference}`}>{r.reference}</Link>
        </span>
      ),
    },
    { key: 'rating', header: 'Rating', render: (r) => <Stars rating={r.rating} size="text-sm" /> },
    { key: 'comment', header: 'Comment', render: (r) => <span className="block max-w-md whitespace-pre-line">{r.comment ?? '—'}</span> },
    { key: 'status', header: 'Status', render: (r) => (r.hidden ? <Badge tone="warning" icon="◌">Hidden</Badge> : <Badge tone="success" icon="✓">Visible</Badge>) },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (r) => (
        <Button size="sm" variant={r.hidden ? 'secondary' : 'ghost'} loading={busy === r.id} onClick={() => toggle(r)}>
          {r.hidden ? 'Show' : 'Hide'}
        </Button>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">Administration</p>
        <h1 className="mt-2 text-4xl">Reviews</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          Hide a review that is abusive or off-topic. Hidden reviews are kept, leave the trip page and its average rating, and can be shown again.
        </p>
      </header>
      <Select label="Show" className="w-48" value={hidden} onChange={(e) => setHidden(e.target.value)} options={FILTERS} />
      {state.error ? (
        <Alert tone="danger" title="We could not load the reviews">{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.reviews} caption="Reviews" empty={state.loading ? 'Loading…' : 'No reviews yet.'} />
      )}
    </div>
  );
}
