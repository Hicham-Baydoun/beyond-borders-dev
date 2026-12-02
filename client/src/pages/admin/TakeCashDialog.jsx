// "Cash received" on a "Cash to collect" alert (cash at a branch). The administrator counts the cash first, then gets
// a one-time code and types it on the customer's screen: the booking is confirmed there, the cash payment is recorded
// under their name, and the alert closes by itself.
import { useState } from 'react';
import { api } from '../../lib/api.js';
import { Alert, Button, Modal, formatPrice } from '../../components/ui';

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
      <Modal open onClose={onClose} title={`Code for booking ${reference}`}>
        <div className="mt-4 space-y-4 text-primary-800">
          <p className="text-center font-mono text-5xl font-semibold tracking-[0.3em] text-primary-900 tabular-nums" aria-label={`Code ${code.split('').join(' ')}`}>
            {code}
          </p>
          <p>
            Type this code on the customer&apos;s screen, in the &ldquo;Code from the staff&rdquo; field. It works once, until {clockTime(expiresAt)}. The booking is confirmed as soon
            as it is typed, and the {formatPrice(amount)} cash payment is recorded under your name on the Payments page.
          </p>
          <div className="flex justify-end">
            <Button onClick={onClose}>Done</Button>
          </div>
        </div>
      </Modal>
    );
  }
  return (
    <Modal open onClose={onClose} title={`Take ${formatPrice(alert.amount)} in cash`} dismissible={!state.busy}>
      <div className="mt-4 space-y-4 text-primary-800">
        <p>
          Count {formatPrice(alert.amount)} from {cash.customerName ?? 'the customer'} for booking <strong className="font-mono">{alert.reference}</strong> first. Then get the code and
          type it on their screen.
        </p>
        {cash.codeReady && <Alert tone="info" title={`${cash.codeIssuedBy ?? 'Someone'} already has a code`}>A new code replaces it.</Alert>}
        {state.error && <Alert tone="danger" title={state.error} />}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:justify-end">
          <Button variant="secondary" onClick={onClose} disabled={state.busy}>
            Cancel
          </Button>
          <Button variant="accent" onClick={getCode} loading={state.busy}>
            I have the cash, get the code
          </Button>
        </div>
      </div>
    </Modal>
  );
}
