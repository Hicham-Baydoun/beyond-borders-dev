// Cash at a branch, on the customer's booking page. The customer chooses the branch (an agent's booking is paid at
// its own branch), goes to the counter, and the staff member who takes the cash types their one-time code here.
// The server checks everything again; this page only shows what it will allow.
import { useCallback, useEffect, useRef, useState } from 'react';
import { cashCodeSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { FormError, FormInput } from '../../components/ui/FormField.jsx';
import { Alert, Button, Select, Spinner, formatPrice } from '../../components/ui';
import { holdEndsAt } from './payment.jsx';
import { tx } from '../../lib/text.js';

// While the customer waits at the counter, the page checks every 5 s whether the staff have a code ready.
const POLL_MS = 5000;
const clockTime = (iso) => new Date(iso).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// { loading, error, data: { fixedBranchId, branches, request }, reload }. onGone: the waiting request closed on the
// server (the booking was paid another way, or stopped waiting), so the booking page should reload.
export function useCash(reference, onGone) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const hadRequest = useRef(false);
  const load = useCallback(
    () =>
      api(`/payments/cash?reference=${reference}`)
        .then((data) => setState({ loading: false, error: null, data }))
        .catch((err) => setState((s) => ({ ...s, loading: false, error: err.message }))),
    [reference],
  );
  useEffect(() => {
    load();
  }, [load]);

  const waitingId = state.data?.request?.id ?? null;
  useEffect(() => {
    if (!waitingId) return undefined;
    const timer = setInterval(load, POLL_MS);
    return () => clearInterval(timer);
  }, [waitingId, load]);

  useEffect(() => {
    if (hadRequest.current && !waitingId) onGone?.();
    hadRequest.current = Boolean(waitingId);
  }, [waitingId]); // eslint-disable-line react-hooks/exhaustive-deps

  return { ...state, reload: load };
}

function ChooseBranch({ booking, secondsLeft, data, onRequested }) {
  const { branches, fixedBranchId } = data;
  const [branchId, setBranchId] = useState(fixedBranchId ? String(fixedBranchId) : '');
  const [state, setState] = useState({ busy: false, error: null });

  if (!branches.length) {
    return (
      <Alert tone="warning" title={fixedBranchId ? tx('The branch that made this booking is closed') : tx('No branch is open right now')}>
        {tx('Pay by card, or call the agency.')}
      </Alert>
    );
  }

  const submit = async (e) => {
    e.preventDefault();
    if (!branchId) return setState({ busy: false, error: tx('Choose the branch where you will pay.') });
    setState({ busy: true, error: null });
    try {
      await api('/payments/cash', { method: 'POST', body: { reference: booking.reference, branchId: Number(branchId) } });
      setState({ busy: false, error: null });
      onRequested();
    } catch (err) {
      setState({ busy: false, error: err.details?.branchId?.[0] ?? err.message });
    }
  };

  const fixed = fixedBranchId ? branches[0] : null;
  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <p className="text-sm text-primary-600">
        {tx('Pay {{totalPrice}} in cash at the counter of a branch before {{secondsLeft}}, when the places are released. The staff take the cash and type a code on this screen to confirm your booking.', { totalPrice: formatPrice(booking.totalPrice), secondsLeft: holdEndsAt(secondsLeft) })}
      </p>
      {fixed ? (
        <p>
          {tx('Your booking is paid at')} <strong>{fixed.name}</strong>, {fixed.city}.
        </p>
      ) : (
        <Select
          label={tx('Branch')}
          className="max-w-sm"
          value={branchId}
          onChange={(e) => {
            setBranchId(e.target.value);
            setState({ busy: false, error: null });
          }}
          placeholder={tx('Choose a branch')}
          options={branches.map((b) => ({ value: String(b.id), label: `${b.name}, ${b.city}` }))}
          error={state.error}
          required
        />
      )}
      {fixed && state.error && <Alert tone="danger" title={state.error} />}
      <Button type="submit" variant="accent" loading={state.busy}>
        {tx('Pay cash at this branch')}
      </Button>
    </form>
  );
}

function AtTheCounter({ booking, request, reload, onPaid }) {
  const form = useApiForm(cashCodeSchema, { cashCode: '' });
  const [leaving, setLeaving] = useState(false);
  const onSubmit = form.submit(async ({ cashCode }) => {
    try {
      onPaid(await api('/payments/cash/confirm', { method: 'POST', body: { reference: booking.reference, cashCode } }));
    } catch (err) {
      reload(); // a wrong, expired or used-up code changes what the staff need to do
      throw err;
    }
  });
  const chooseAgain = async () => {
    setLeaving(true);
    try {
      await api('/payments/cash/cancel', { method: 'POST', body: { reference: booking.reference } });
    } finally {
      setLeaving(false);
      reload();
    }
  };
  const code = form.register('cashCode');
  return (
    <div className="space-y-5">
      <div className="space-y-2 border border-primary-900/10 bg-surface p-5">
        <p className="eyebrow text-primary-500">{tx('Paying in cash at')}</p>
        <p className="font-display text-2xl text-primary-900">
          {request.branch.name}, {request.branch.city}
        </p>
        <p className="text-sm text-primary-600">
          {tx('Hand {{totalPrice}} to the staff at the counter and tell them your booking reference,', { totalPrice: formatPrice(booking.totalPrice) })} <strong className="font-mono">{booking.reference}</strong>.
        </p>
        <p role="status" aria-live="polite" className="text-sm font-medium text-primary-800">
          {request.codeReady
            ? tx('✓ {{value}} took your cash and has the code. They type it below (it works until {{codeExpiresAt}}).', { value: request.codeIssuedBy ?? tx('The staff'), codeExpiresAt: clockTime(request.codeExpiresAt) })
            : tx('◷ Waiting for the staff to take your cash.')}
        </p>
      </div>
      <form onSubmit={onSubmit} noValidate className="max-w-xs space-y-3">
        <FormError form={form} />
        <FormInput
          form={form}
          name="cashCode"
          label={tx('Code from the staff')}
          hint={tx('The staff type it after taking your cash.')}
          inputMode="numeric"
          autoComplete="off"
          maxLength={6}
          placeholder={tx('6 digits')}
          {...code}
          onChange={(e) => {
            e.target.value = e.target.value.replace(/\D/g, '').slice(0, 6);
            return code.onChange(e);
          }}
        />
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting}>
          {tx('Confirm payment')}
        </Button>
      </form>
      <Button variant="ghost" size="sm" onClick={chooseAgain} loading={leaving}>
        {tx('Choose another branch')}
      </Button>
    </div>
  );
}

// cash: useCash() from the pay section (it also decides which tab opens first).
export default function CashPayment({ booking, secondsLeft, cash, onPaid }) {
  if (cash.loading) return <Spinner label={tx('Loading the branches')} />;
  if (cash.error || !cash.data) return <Alert tone="danger" title={tx('We could not load the branches')}>{cash.error}</Alert>;
  if (cash.data.request) return <AtTheCounter booking={booking} request={cash.data.request} reload={cash.reload} onPaid={onPaid} />;
  return <ChooseBranch booking={booking} secondsLeft={secondsLeft} data={cash.data} onRequested={cash.reload} />;
}
