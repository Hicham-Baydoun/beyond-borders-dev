// /agent/payments: the refunds the agency still has to pay back (FR-PAY-06). Cash and bank-transfer refunds are
// marked paid here by the agent who hands over the money; card refunds complete on their own when the payment
// provider confirms them. Office payments are recorded on each booking's page (FR-PAY-04).
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { refundCompleteSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { branchFilterOptions, useBranches } from '../../lib/useBranches.js';
import { formatDay } from '../../lib/format.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import { Alert, Badge, Button, Input, Modal, Select, Table, formatPrice, useToast } from '../../components/ui';
import { methodLabel } from '../booking/BookingActions.jsx';
import { tx } from '../../lib/text.js';

export const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// The amount is the one the cancellation policy calculated; it is shown, not typed.
export function RefundCompleteDialog({ refund, reference, onClose, onDone }) {
  const form = useApiForm(refundCompleteSchema, { paidOn: localToday(), receiptNo: '' });
  const onSubmit = form.submit(async (values) => {
    const r = await api(`/payments/refunds/${refund.id}/complete`, { method: 'POST', body: { ...values, amount: refund.amount } });
    onDone(r);
  });
  const busy = form.formState.isSubmitting;
  return (
    <Modal open onClose={onClose} title={tx('Pay back {{amount}}{{value}}', { amount: formatPrice(refund.amount), value: reference ? ` for ${reference}` : '' })} dismissible={!busy}>
      <form onSubmit={onSubmit} className="mt-4 space-y-4" noValidate>
        <p>{tx('Record this once the {{value}}. The booking becomes Refunded.', { value: refund.method === 'CASH' ? tx('cash has been handed to the customer') : tx('bank transfer has been sent') })}</p>
        <FormError form={form} />
        <Input label={tx('Amount')} value={formatPrice(refund.amount)} readOnly hint={tx('Set by the cancellation policy; it cannot be changed.')} />
        <FormInput form={form} name="paidOn" label={tx('Date paid')} type="date" max={localToday()} required />
        <FormInput form={form} name="receiptNo" label={refund.method === 'CASH' ? tx('Receipt number') : tx('Transfer number')} autoComplete="off" required />
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={busy}>{tx('Cancel')}</Button>
          <Button type="submit" loading={busy}>{tx('Record refund paid')}</Button>
        </div>
      </form>
    </Modal>
  );
}

export default function Payments() {
  const toast = useToast();
  const [tab, setTab] = useState('PENDING');
  const [state, setState] = useState({ loading: true, error: null, refunds: [] });
  const [paying, setPaying] = useState(null);
  const [branchId, setBranchId] = useState('');
  const { isSuper, branches } = useBranches();

  const load = useCallback(() => {
    setState((s) => ({ ...s, loading: true }));
    api(`/payments/refunds?status=${tab}${branchId ? `&branchId=${branchId}` : ''}`)
      .then((r) => setState({ loading: false, error: null, refunds: r.refunds }))
      .catch((err) => setState({ loading: false, error: err.message, refunds: [] }));
  }, [tab, branchId]);
  useEffect(load, [load]);

  const columns = [
    { key: 'ref', header: tx('Booking'), render: (r) => (r.booking ? <Link className="font-mono font-semibold underline-offset-2 hover:underline" to={`/agent/bookings/${r.booking.reference}`}>{r.booking.reference}</Link> : '—') },
    { key: 'customer', header: tx('Customer'), render: (r) => r.booking?.customerName ?? '—' },
    { key: 'branch', header: tx('Branch'), render: (r) => r.booking?.branchName ?? tx('Online') },
    { key: 'trip', header: tx('Trip'), render: (r) => <span className="block max-w-[14rem] truncate">{r.booking?.tripTitle ?? '—'}</span> },
    { key: 'method', header: tx('Method'), render: (r) => methodLabel(r.method) },
    { key: 'reason', header: tx('Reason'), render: (r) => <span className="block max-w-[14rem] truncate">{r.reason ?? '—'}</span> },
    { key: 'date', header: tab === 'PENDING' ? tx('Cancelled on') : tx('Paid on'), render: (r) => formatDay(new Date(r.paidOn).toISOString().slice(0, 10)) },
    { key: 'amount', header: tx('Amount'), align: 'right', render: (r) => <span className="tabular-nums">{formatPrice(r.amount)}</span> },
    {
      key: 'action',
      header: <span className="sr-only">{tx('Action')}</span>,
      align: 'right',
      render: (r) =>
        r.refundStatus === 'COMPLETED' ? (
          <Badge tone="success" icon="✓">{tx('Paid back')}</Badge>
        ) : r.method === 'CARD' ? (
          <Badge tone="warning" icon="◷">{tx('With the payment provider')}</Badge>
        ) : (
          <Button size="sm" onClick={() => setPaying(r)}>{tx('Record paid')}</Button>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Front desk')}</p>
        <h1 className="mt-2 text-4xl">{tx('Refunds')}</h1>
        <p className="mt-2 max-w-2xl text-primary-600">{tx('Office payments are recorded on each booking\'s page. Here are the refunds to pay back after cancellations.')}</p>
      </header>

      <div className="flex flex-wrap items-end justify-between gap-3">
      <div role="group" aria-label={tx('Show refunds')} className="flex gap-2">
        <Button size="sm" variant={tab === 'PENDING' ? 'primary' : 'secondary'} aria-pressed={tab === 'PENDING'} onClick={() => setTab('PENDING')}>{tx('To pay back')}</Button>
        <Button size="sm" variant={tab === 'COMPLETED' ? 'primary' : 'secondary'} aria-pressed={tab === 'COMPLETED'} onClick={() => setTab('COMPLETED')}>{tx('Paid back')}</Button>
      </div>
      {isSuper && <Select label={tx('Branch')} className="w-56" value={branchId} onChange={(e) => setBranchId(e.target.value)} options={branchFilterOptions(branches)} />}
      </div>

      {state.error ? (
        <Alert tone="danger" title={tx('We could not load the refunds')}>{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.refunds} caption={tx('Refunds')} empty={state.loading ? tx('Loading…') : tab === 'PENDING' ? tx('Nothing to pay back.') : tx('No refunds yet.')} />
      )}

      {paying && (
        <RefundCompleteDialog
          refund={paying}
          reference={paying.booking?.reference}
          onClose={() => setPaying(null)}
          onDone={(r) => {
            setPaying(null);
            toast.success(tx('Refund recorded'), r.message);
            load();
          }}
        />
      )}
    </div>
  );
}
