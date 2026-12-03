// /admin/reviews: hide inappropriate reviews (FR-REV-02, KAN-61). Hidden, never deleted: a hidden review leaves the
// trip page and its average, and can be shown again. Every change is in the audit log.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { REVIEW_MAX, reviewReplySchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { Alert, Badge, Button, Modal, Select, Table, Textarea, useToast } from '../../components/ui';
import { FormError, fieldError } from '../../components/ui/FormField.jsx';
import { AgencyReply, Stars } from '../booking/Review.jsx';
import { mark, tx } from '../../lib/text.js';

// ENH-10 (KAN-115): reply (or edit the reply), with a preview of how it looks on the trip page. The first reply
// emails the customer; an edit does not.
function ReplyDialog({ review, onClose, onSaved }) {
  const form = useApiForm(reviewReplySchema, { reply: review.reply ?? '' });
  const text = form.watch('reply') ?? '';
  const onSubmit = form.submit(async (values) => onSaved(await api(`/reviews/${review.id}/reply`, { method: 'PUT', body: values })));
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={review.reply ? tx('Edit the reply') : tx('Reply to {{value}}', { value: review.customerName ?? tx('the customer') })} dismissible={!busy}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <FormError form={form} />
        <Textarea
          label={tx('Reply')}
          rows={4}
          maxLength={REVIEW_MAX}
          hint={tx('{{length}} of {{value}} characters. {{value2}}', { length: text.length, value: REVIEW_MAX.toLocaleString('en-US'), value2: review.reply ? tx('Editing sends no new email.') : tx('The customer is told by email.') })}
          error={fieldError(form, 'reply')}
          {...form.register('reply')}
        />
        <div className="border border-primary-900/10 bg-surface p-4" aria-label={tx('Preview')}>
          <p className="text-xs uppercase tracking-[0.2em] text-primary-500">{tx('Preview on the trip page')}</p>
          <div className="mt-2">
            <Stars rating={review.rating} size="text-sm" />
            {review.comment && <p className="mt-1 whitespace-pre-line text-sm text-primary-700">{review.comment}</p>}
            <AgencyReply reply={text.trim() || '…'} />
          </div>
        </div>
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>{tx('Cancel')}</Button>
          <Button type="submit" loading={busy}>{review.reply ? tx('Save reply') : tx('Publish reply')}</Button>
        </div>
      </form>
    </Modal>
  );
}

const FILTERS = [
  { value: '', label: mark('All reviews') },
  { value: 'false', label: mark('Visible') },
  { value: 'true', label: mark('Hidden') },
];
const day = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

export default function Reviews() {
  const toast = useToast();
  const [hidden, setHidden] = useState('');
  const [state, setState] = useState({ loading: true, error: null, reviews: [] });
  const [busy, setBusy] = useState(null);
  const [replying, setReplying] = useState(null);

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
    { key: 'date', header: tx('Date'), render: (r) => <span className="whitespace-nowrap">{day.format(new Date(r.createdAt))}</span> },
    { key: 'trip', header: tx('Trip'), render: (r) => <Link className="font-medium text-primary-900 underline-offset-2 hover:underline" to={`/packages/${r.packageId}`}>{r.packageTitle}</Link> },
    {
      key: 'customer',
      header: tx('Customer'),
      render: (r) => (
        <span>
          {r.customerName}
          <Link className="block font-mono text-xs text-primary-600 underline-offset-2 hover:underline" to={`/agent/bookings/${r.reference}`}>{r.reference}</Link>
        </span>
      ),
    },
    { key: 'rating', header: tx('Rating'), render: (r) => <Stars rating={r.rating} size="text-sm" /> },
    {
      key: 'comment',
      header: tx('Comment'),
      render: (r) => (
        <span className="block max-w-md whitespace-pre-line">
          {r.comment ?? '—'}
          <AgencyReply reply={r.reply} />
        </span>
      ),
    },
    { key: 'status', header: tx('Status'), render: (r) => (r.hidden ? <Badge tone="warning" icon="◌">{tx('Hidden')}</Badge> : <Badge tone="success" icon="✓">{tx('Visible')}</Badge>) },
    {
      key: 'actions',
      header: <span className="sr-only">{tx('Actions')}</span>,
      align: 'right',
      render: (r) => (
        <span className="flex justify-end gap-2">
          {!r.hidden && (
            <Button size="sm" variant="secondary" onClick={() => setReplying(r)}>
              {r.reply ? tx('Edit reply') : tx('Reply')}
            </Button>
          )}
          <Button size="sm" variant={r.hidden ? 'secondary' : 'ghost'} loading={busy === r.id} onClick={() => toggle(r)}>
            {r.hidden ? tx('Show') : tx('Hide')}
          </Button>
        </span>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Administration')}</p>
        <h1 className="mt-2 text-4xl">{tx('Reviews')}</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          {tx('Hide a review that is abusive or off-topic. Hidden reviews are kept, leave the trip page and its average rating, and can be shown again.')}
        </p>
      </header>
      <Select label={tx('Show')} className="w-48" value={hidden} onChange={(e) => setHidden(e.target.value)} options={FILTERS} />
      {state.error ? (
        <Alert tone="danger" title={tx('We could not load the reviews')}>{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.reviews} caption={tx('Reviews')} empty={state.loading ? tx('Loading…') : tx('No reviews yet.')} />
      )}
      {replying && (
        <ReplyDialog
          review={replying}
          onClose={() => setReplying(null)}
          onSaved={(r) => {
            toast.success(r.message);
            setReplying(null);
            load();
          }}
        />
      )}
    </div>
  );
}
