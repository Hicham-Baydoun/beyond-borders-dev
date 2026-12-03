// /agent/cash: customers waiting to pay cash at this branch (a super admin sees every branch). Take the cash, press
// "Cash received" to get a one-time code, and type it on the customer's screen: the booking is confirmed there and
// the payment is recorded under your name. Recording cash yourself on a booking's page needs no code (FR-PAY-04).
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useBranches } from '../../lib/useBranches.js';
import { Alert, Badge, Button, Modal, Select, Table, formatPrice, useToast } from '../../components/ui';
import { tx } from '../../lib/text.js';

// The list refreshes on its own, so a customer who just chose this branch appears without reloading.
const REFRESH_MS = 10_000;
const clockTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

function TakeCashDialog({ request, onClose, onIssued }) {
  const [state, setState] = useState({ busy: false, error: null, issued: null });
  const b = request.booking;
  const getCode = async () => {
    setState({ busy: true, error: null, issued: null });
    try {
      const issued = await api(`/payments/cash-requests/${request.id}/code`, { method: 'POST' });
      setState({ busy: false, error: null, issued });
      onIssued();
    } catch (err) {
      setState({ busy: false, error: err.message, issued: null });
    }
  };

  if (state.issued) {
    return (
      <Modal open onClose={onClose} title={tx('Code for booking {{reference}}', { reference: state.issued.reference })}>
        <div className="mt-4 space-y-4 text-primary-800">
          <p className="text-center font-mono text-5xl font-semibold tracking-[0.3em] text-primary-900 tabular-nums" aria-label={tx('Code {{value}}', { value: state.issued.code.split('').join(' ') })}>
            {state.issued.code}
          </p>
          <p>
            {tx('Type this code on the customer\'s screen, in the confirmation code field. It works once, until {{expiresAt}}. The booking is confirmed as soon as it is typed, and the {{amount}} cash payment is recorded under your name.', { expiresAt: clockTime(state.issued.expiresAt), amount: formatPrice(state.issued.amount) })}
          </p>
          <div className="flex justify-end">
            <Button onClick={onClose}>{tx('Done')}</Button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title={tx('Take {{totalPrice}} in cash', { totalPrice: formatPrice(b.totalPrice) })} dismissible={!state.busy}>
      <div className="mt-4 space-y-4 text-primary-800">
        <p>
          {tx('Count {{totalPrice}} from {{value}} for booking', { totalPrice: formatPrice(b.totalPrice), value: b.customerName ?? tx('the customer') })} <strong className="font-mono">{b.reference}</strong> {tx('first. Then get the code and type it on their screen.')}
        </p>
        {request.codeReady && <Alert tone="info" title={tx('{{value}} already has a code', { value: request.codeIssuedBy ?? tx('Someone') })}>{tx('A new code replaces it.')}</Alert>}
        {state.error && <Alert tone="danger" title={state.error} />}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={state.busy}>
            {tx('Cancel')}
          </Button>
          <Button variant="accent" onClick={getCode} loading={state.busy}>
            {tx('I have the cash, get the code')}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

export default function CashPayments() {
  const toast = useToast();
  const { isSuper, branches } = useBranches();
  const [branchId, setBranchId] = useState('');
  const [state, setState] = useState({ loading: true, error: null, requests: [] });
  const [taking, setTaking] = useState(null);

  const load = useCallback(
    () =>
      api(`/payments/cash-requests${branchId ? `?branchId=${branchId}` : ''}`)
        .then((r) => setState({ loading: false, error: null, requests: r.requests }))
        .catch((err) => setState({ loading: false, error: err.message, requests: [] })),
    [branchId],
  );
  useEffect(() => {
    load();
    const timer = setInterval(load, REFRESH_MS);
    return () => clearInterval(timer);
  }, [load]);

  const columns = [
    {
      key: 'ref',
      header: tx('Booking'),
      render: (r) =>
        r.booking ? (
          <Link className="font-mono font-semibold underline-offset-2 hover:underline" to={`/agent/bookings/${r.booking.reference}`}>
            {r.booking.reference}
          </Link>
        ) : (
          '—'
        ),
    },
    { key: 'customer', header: tx('Customer'), render: (r) => r.booking?.customerName ?? '—' },
    { key: 'trip', header: tx('Trip'), render: (r) => <span className="block max-w-[14rem] truncate">{r.booking?.tripTitle ?? '—'}</span> },
    ...(isSuper ? [{ key: 'branch', header: tx('Branch'), render: (r) => r.branch.name }] : []),
    { key: 'since', header: tx('Waiting since'), render: (r) => clockTime(r.createdAt) },
    { key: 'hold', header: tx('Places held until'), render: (r) => (r.booking ? clockTime(r.booking.holdUntil) : '—') },
    { key: 'amount', header: tx('Amount'), align: 'right', render: (r) => <span className="tabular-nums">{r.booking ? formatPrice(r.booking.totalPrice) : '—'}</span> },
    {
      key: 'action',
      header: <span className="sr-only">{tx('Action')}</span>,
      align: 'right',
      render: (r) => (
        <div className="flex flex-wrap items-center justify-end gap-2">
          {r.codeReady && (
            <Badge tone="warning" icon="◷">
              {tx('Code with {{value}} until {{codeExpiresAt}}', { value: r.codeIssuedBy ?? tx('staff'), codeExpiresAt: clockTime(r.codeExpiresAt) })}
            </Badge>
          )}
          <Button size="sm" variant={r.codeReady ? 'secondary' : 'primary'} onClick={() => setTaking(r)}>
            {r.codeReady ? tx('New code') : tx('Cash received')}
          </Button>
        </div>
      ),
    },
  ];

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Front desk')}</p>
        <h1 className="mt-2 text-4xl">{tx('Cash payments')}</h1>
        <p className="mt-2 max-w-2xl text-primary-600">
          {tx('Customers who chose to pay cash at {{value}}. Take the cash, get the code and type it on the customer\'s screen: their booking is confirmed there. To record cash yourself, use the booking\'s page; no code is needed.', { value: isSuper ? tx('a branch') : tx('your branch') })}
        </p>
      </header>

      {isSuper && (
        <Select
          label={tx('Branch')}
          className="w-56"
          value={branchId}
          onChange={(e) => setBranchId(e.target.value)}
          options={[{ value: '', label: tx('Every branch') }, ...branches.filter((b) => b.active).map((b) => ({ value: String(b.id), label: b.name }))]}
        />
      )}

      {state.error ? (
        <Alert tone="danger" title={tx('We could not load the cash payments')}>{state.error}</Alert>
      ) : (
        <Table columns={columns} rows={state.requests} caption={tx('Customers waiting to pay cash')} empty={state.loading ? tx('Loading…') : tx('Nobody is waiting to pay cash.')} />
      )}

      {taking && (
        <TakeCashDialog
          request={taking}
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
