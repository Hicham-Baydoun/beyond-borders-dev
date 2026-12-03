// /admin/alerts (ALERT-01, KAN-101): card payments that arrived too late or with the wrong amount (refunded
// automatically), and card refunds that failed. Open alerts first, oldest first; "Retry refund" sends a failed card
// refund again; "Mark as handled" records who and when (in the audit log too).
// Cash at a branch: "Cash to collect" alerts, one per customer waiting to pay cash at this branch. "Cash received"
// gives the code to type on the customer's screen; the alert then closes by itself and the payment is on Payments.
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { Alert, Badge, Button, Select, Table, formatPrice, useToast } from '../../components/ui';
import TakeCashDialog from './TakeCashDialog.jsx';

const KIND = {
  MAIL_BUDGET: { tone: 'warning', label: 'Daily email usage' },
  WRONG_AMOUNT: { label: 'Wrong amount', tone: 'warning' },
  PAID_LATE: { label: 'Paid late', tone: 'warning' },
  REFUND_FAILED: { label: 'Refund failed', tone: 'danger' },
  CASH_WAITING: { label: 'Cash to collect', tone: 'accent' },
};
// The open list refreshes on its own, so a customer who just chose this branch appears without reloading.
const REFRESH_MS = 15_000;
const clockTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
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
  const [taking, setTaking] = useState(null); // the "Cash to collect" alert being served

  const load = useCallback(() => {
    api(`/admin/alerts?status=${status}`)
      .then((r) => setState({ loading: false, error: null, alerts: r.alerts }))
      .catch((err) => setState({ loading: false, error: err.message, alerts: [] }));
  }, [status]);
  useEffect(() => {
    load();
    if (status !== 'open') return undefined;
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load, status]);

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
        <span className="block min-w-[16rem] max-w-md whitespace-normal">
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
          <span className="block max-w-[14rem] whitespace-normal text-right text-xs text-primary-600">Handled by {a.handledBy}, {when.format(new Date(a.handledAt))}</span>
        ) : a.cash ? (
          // Cash to collect: it closes by itself once the code is typed (or the customer stops waiting).
          <span className="flex flex-col items-end gap-1">
            <Button size="sm" variant={a.cash.codeReady ? 'secondary' : 'primary'} onClick={() => setTaking(a)}>
              {a.cash.codeReady ? 'New code' : 'Cash received'}
            </Button>
            {a.cash.codeReady && (
              <span className="max-w-[13rem] whitespace-normal text-right text-xs text-primary-600">
                ◷ Code with {a.cash.codeIssuedBy ?? 'staff'} until {clockTime(a.cash.codeExpiresAt)}
              </span>
            )}
          </span>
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
          Customers waiting to pay cash at your counter: take the cash, press <strong>Cash received</strong> and type the code on the customer&apos;s screen; the booking is confirmed there and the payment appears on the Payments page.
          Also card payments that arrived too late or with the wrong amount (they are refunded automatically), and card refunds that failed: retry a failed refund once the customer&apos;s card works, then mark the alert as handled.
        </p>
      </header>
      <Select label="Show" className="w-48" value={status} onChange={(e) => setStatus(e.target.value)} options={STATUSES} />
      {state.error ? (
        <Alert tone="danger" title="We could not load the alerts">{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.alerts} caption="Alerts" empty={state.loading ? 'Loading…' : status === 'open' ? 'Nothing needs your attention.' : 'No alerts.'} />
      )}
      {taking && (
        <TakeCashDialog
          alert={taking}
          onClose={() => {
            setTaking(null);
            load();
          }}
          onIssued={() => toast.success('Code ready', 'Type it on the customer’s screen.')}
        />
      )}
    </div>
  );
}
