// "Cash received" on a "Cash to collect" alert (cash at a branch). The administrator counts the cash first, then gets
// a one-time code and types it on the customer's screen: the booking is confirmed there, the cash payment is recorded
// under their name, and the alert closes by itself.
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Button, Modal, formatPrice } from '../../components/ui';
import { tx } from '../../lib/text.js';

const clockTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// alert: an open CASH_WAITING alert ({ reference, amount, cash: { id, customerName, codeReady, codeIssuedBy } }).
export default function TakeCashDialog({ alert, onClose, onIssued }) {
  const [state, setState] = useState({ busy: false, error: null, issued: null });
  const { cash } = alert;
  const getCode = async () => {
    setState({ busy: true, error: null, issued: null });
    try {
      const issued = await api(`/payments/cash-requests/${cash.id}/code`, { method: 'POST' });
      setState({ busy: false, error: null, issued });
      onIssued?.();
    } catch (err) {
      setState({ busy: false, error: err.message, issued: null });
    }
  };

  if (state.issued) {
    const { code, expiresAt, reference, amount } = state.issued;
    return (
      <Modal open onClose={onClose} title={tx('Code for booking {{reference}}', { reference })}>
        <div className="mt-4 space-y-4 text-primary-800">
          <p className="text-center font-mono text-5xl font-semibold tracking-[0.3em] text-primary-900 tabular-nums" aria-label={tx('Code {{value}}', { value: code.split('').join(' ') })}>
            {code}
          </p>
          <p>
            {tx('Type this code on the customer\'s screen, in the “Code from the staff” field. It works once, until {{expiresAt}}. The booking is confirmed as soon as it is typed, and the {{amount}} cash payment is recorded under your name on the Payments page.', { expiresAt: clockTime(expiresAt), amount: formatPrice(amount) })}
          </p>
          <div className="flex justify-end">
            <Button onClick={onClose}>{tx('Done')}</Button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title={tx('Take {{amount}} in cash', { amount: formatPrice(alert.amount) })} dismissible={!state.busy}>
      <div className="mt-4 space-y-4 text-primary-800">
        <p>
          {tx('Count {{amount}} from {{value}} for booking', { amount: formatPrice(alert.amount), value: cash.customerName ?? tx('the customer') })} <strong className="font-mono">{alert.reference}</strong> {tx('first. Then get the code and type it on their screen.')}
        </p>
        {cash.codeReady && <Alert tone="info" title={tx('{{value}} already has a code', { value: cash.codeIssuedBy ?? tx('Someone') })}>{tx('A new code replaces it.')}</Alert>}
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
