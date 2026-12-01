// /admin/alerts (ALERT-01, KAN-101): card payments that arrived too late or with the wrong amount (refunded
// automatically), and card refunds that failed. Open alerts first, oldest first; "Retry refund" sends a failed card
// refund again; "Mark as handled" records who and when (in the audit log too).
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Select, Table, formatPrice, useToast } from '../../components/ui';

const KIND = {
  MAIL_BUDGET: { tone: 'warning', label: 'Daily email usage' },
  WRONG_AMOUNT: { label: 'Wrong amount', tone: 'warning' },
  PAID_LATE: { label: 'Paid late', tone: 'warning' },
  REFUND_FAILED: { label: 'Refund failed', tone: 'danger' },
};
const STATUSES = [
  { value: 'open', label: 'Open' },
  { value: 'handled', label: 'Handled' },
  { value: 'all', label: 'All' },
];
const when = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

// On the staff dashboard: what needs an administrator now. Nothing shows when all is clear.
export function NeedsAttention() {
  const [counts, setCounts] = useState(null);
  useEffect(() => {
    api('/admin/alerts/summary').then(setCounts).catch(() => setCounts(null));
  }, []);
  if (!counts || (!counts.openAlerts && !counts.failedEmails)) return null;
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  return (
    <Alert
      tone="warning"
      title="Needs your attention"
      action={
        <span className="flex flex-wrap gap-2">
          {counts.openAlerts > 0 && <Button size="sm" variant="secondary" to="/admin/alerts">Open alerts</Button>}
          {counts.failedEmails > 0 && <Button size="sm" variant="ghost" to="/admin/emails">Failed emails</Button>}
        </span>
      }
    >
      {[counts.openAlerts && plural(counts.openAlerts, 'payment alert', 'payment alerts'), counts.failedEmails && plural(counts.failedEmails, 'email could not be sent', 'emails could not be sent')].filter(Boolean).join(' · ')}
    </Alert>
  );
}

export default function Alerts() {
  const toast = useToast();
  const [status, setStatus] = useState('open');
  const [state, setState] = useState({ loading: true, error: null, alerts: [] });
  const [busy, setBusy] = useState(null); // `${action}:${id}`

  const load = useCallback(() => {
    api(`/admin/alerts?status=${status}`)
      .then((r) => setState({ loading: false, error: null, alerts: r.alerts }))
      .catch((err) => setState({ loading: false, error: err.message, alerts: [] }));
  }, [status]);
  useEffect(load, [load]);

  const act = async (key, call, failTitle) => {
    setBusy(key);
    try {
      const r = await call();
      toast.success(r.message);
      load();
    } catch (err) {
      toast.error(failTitle, err.message);
    } finally {
      setBusy(null);
    }
  };
  const retry = (a) => act(`retry:${a.id}`, () => api(`/payments/refunds/${a.paymentId}/retry`, { method: 'POST' }), 'Refund not sent');
  const handled = (a) => act(`handled:${a.id}`, () => api(`/admin/alerts/${a.id}/handled`, { method: 'POST' }), 'Not changed');

  const columns = [
    { key: 'when', header: 'When', render: (a) => <span className="whitespace-nowrap">{when.format(new Date(a.createdAt))}</span> },
    { key: 'kind', header: 'Alert', render: (a) => <Badge tone={KIND[a.kind]?.tone ?? 'neutral'}>{KIND[a.kind]?.label ?? a.kind}</Badge> },
    {
      key: 'message',
      header: 'What happened',
      render: (a) => (
        <span className="block max-w-md">
          {a.message}
          {a.reference && <Link className="block font-mono text-xs text-primary-600 underline-offset-2 hover:underline" to={`/agent/bookings/${a.reference}`}>Open booking {a.reference}</Link>}
        </span>
      ),
    },
    { key: 'amount', header: 'Amount', align: 'right', render: (a) => <span className="tabular-nums">{a.amount ? formatPrice(a.amount) : '—'}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      align: 'right',
      render: (a) =>
        a.handledAt ? (
          <span className="text-xs text-primary-600">Handled by {a.handledBy}, {when.format(new Date(a.handledAt))}</span>
        ) : (
          <span className="flex justify-end gap-2">
            {a.canRetry && <Button size="sm" loading={busy === `retry:${a.id}`} onClick={() => retry(a)}>Retry refund</Button>}
            <Button size="sm" variant="secondary" loading={busy === `handled:${a.id}`} onClick={() => handled(a)}>Mark as handled</Button>
          </span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">Administration</p>
        <h1 className="mt-2 text-4xl">Alerts</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          Card payments that arrived too late or with the wrong amount (they are refunded automatically), and card refunds that failed. Retry a failed refund once the customer&apos;s card works, then mark the alert as handled.
        </p>
      </header>
      <Select label="Show" className="w-48" value={status} onChange={(e) => setStatus(e.target.value)} options={STATUSES} />
      {state.error ? (
        <Alert tone="danger" title="We could not load the alerts">{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.alerts} caption="Alerts" empty={state.loading ? 'Loading…' : status === 'open' ? 'Nothing needs your attention.' : 'No alerts.'} />
      )}
    </div>
  );
}
