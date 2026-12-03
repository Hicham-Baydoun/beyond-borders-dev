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
import { mark, tx } from '../../lib/text.js';

const KIND = {
  MAIL_BUDGET: { tone: 'warning', label: mark('Daily email usage') },
  WRONG_AMOUNT: { label: mark('Wrong amount'), tone: 'warning' },
  PAID_LATE: { label: mark('Paid late'), tone: 'warning' },
  REFUND_FAILED: { label: mark('Refund failed'), tone: 'danger' },
  CASH_WAITING: { label: mark('Cash to collect'), tone: 'accent' },
};
// The open list refreshes on its own, so a customer who just chose this branch appears without reloading.
const REFRESH_MS = 15_000;
const clockTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const STATUSES = [
  { value: 'open', label: mark('Open') },
  { value: 'handled', label: mark('Handled') },
  { value: 'all', label: mark('All') },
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
      title={tx('Needs your attention')}
      action={
        <span className="flex flex-wrap gap-2">
          {counts.openAlerts > 0 && <Button size="sm" variant="secondary" to="/admin/alerts">{tx('Open alerts')}</Button>}
          {counts.failedEmails > 0 && <Button size="sm" variant="ghost" to="/admin/emails">{tx('Failed emails')}</Button>}
        </span>
      }
    >
      {[counts.openAlerts && plural(counts.openAlerts, tx('payment alert'), tx('payment alerts')), counts.failedEmails && plural(counts.failedEmails, tx('email could not be sent'), tx('emails could not be sent'))].filter(Boolean).join(' · ')}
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
  const retry = (a) => act(`retry:${a.id}`, () => api(`/payments/refunds/${a.paymentId}/retry`, { method: 'POST' }), tx('Refund not sent'));
  const handled = (a) => act(`handled:${a.id}`, () => api(`/admin/alerts/${a.id}/handled`, { method: 'POST' }), tx('Not changed'));

  const columns = [
    { key: 'when', header: tx('When'), render: (a) => <span className="whitespace-nowrap">{when.format(new Date(a.createdAt))}</span> },
    { key: 'kind', header: tx('Alert'), render: (a) => <Badge tone={KIND[a.kind]?.tone ?? 'neutral'}>{KIND[a.kind]?.label ?? a.kind}</Badge> },
    {
      key: 'message',
      header: tx('What happened'),
      render: (a) => (
        <span className="block min-w-[16rem] max-w-md whitespace-normal">
          {a.message}
          {a.reference && <Link className="block font-mono text-xs text-primary-600 underline-offset-2 hover:underline" to={`/agent/bookings/${a.reference}`}>{tx('Open booking {{reference}}', { reference: a.reference })}</Link>}
        </span>
      ),
    },
    { key: 'amount', header: tx('Amount'), align: 'right', render: (a) => <span className="tabular-nums">{a.amount ? formatPrice(a.amount) : '—'}</span> },
    {
      key: 'actions',
      header: <span className="sr-only">{tx('Actions')}</span>,
      align: 'right',
      render: (a) =>
        a.handledAt ? (
          <span className="block max-w-[14rem] whitespace-normal text-end text-xs text-primary-600">{tx('Handled by {{handledBy}}, {{value}}', { handledBy: a.handledBy, value: when.format(new Date(a.handledAt)) })}</span>
        ) : a.cash ? (
          // Cash to collect: it closes by itself once the code is typed (or the customer stops waiting).
          <span className="flex flex-col items-end gap-1">
            <Button size="sm" variant={a.cash.codeReady ? 'secondary' : 'primary'} onClick={() => setTaking(a)}>
              {a.cash.codeReady ? tx('New code') : tx('Cash received')}
            </Button>
            {a.cash.codeReady && (
              <span className="max-w-[13rem] whitespace-normal text-end text-xs text-primary-600">
                {tx('◷ Code with {{value}} until {{codeExpiresAt}}', { value: a.cash.codeIssuedBy ?? tx('staff'), codeExpiresAt: clockTime(a.cash.codeExpiresAt) })}
              </span>
            )}
          </span>
        ) : (
          <span className="flex justify-end gap-2">
            {a.canRetry && <Button size="sm" loading={busy === `retry:${a.id}`} onClick={() => retry(a)}>{tx('Retry refund')}</Button>}
            <Button size="sm" variant="secondary" loading={busy === `handled:${a.id}`} onClick={() => handled(a)}>{tx('Mark as handled')}</Button>
          </span>
        ),
    },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Administration')}</p>
        <h1 className="mt-2 text-4xl">{tx('Alerts')}</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          {tx('Customers waiting to pay cash at your counter: take the cash, press')} <strong>{tx('Cash received')}</strong> {tx('and type the code on the customer\'s screen; the booking is confirmed there and the payment appears on the Payments page. Also card payments that arrived too late or with the wrong amount (they are refunded automatically), and card refunds that failed: retry a failed refund once the customer\'s card works, then mark the alert as handled.')}
        </p>
      </header>
      <Select label={tx('Show')} className="w-48" value={status} onChange={(e) => setStatus(e.target.value)} options={STATUSES} />
      {state.error ? (
        <Alert tone="danger" title={tx('We could not load the alerts')}>{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.alerts} caption={tx('Alerts')} empty={state.loading ? tx('Loading…') : status === 'open' ? tx('Nothing needs your attention.') : tx('No alerts.')} />
      )}
      {taking && (
        <TakeCashDialog
          alert={taking}
          onClose={() => {
            setTaking(null);
            load();
          }}
          onIssued={() => toast.success(tx('Code ready'), tx('Type it on the customer’s screen.'))}
        />
      )}
    </div>
  );
}
