// Pieces shared by the booking summary, the payment link and the payment result pages.
import { useEffect, useState } from 'react';
import { cardBrand, cardDetailsSchema, cardDigits } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { fieldError, FormError } from '../../components/ui/FormField.jsx';
import { Alert, Button, Input, formatPrice } from '../../components/ui';
import { tx } from '../../lib/text.js';

// Which card flow the server uses: 'demo' (the card form below) or 'stripe' (Stripe Checkout). null while loading.
export function usePaymentOptions() {
  const [options, setOptions] = useState(null);
  useEffect(() => {
    api('/payments/options')
      .then(setOptions)
      .catch(() => setOptions({ card: 'demo' }));
  }, []);
  return options;
}

// "4242424242424242" -> "4242 4242 4242 4242" while typing.
const formatCardNumber = (v) => cardDigits(v).replace(/\D/g, '').slice(0, 19).replace(/(\d{4})(?=\d)/g, '$1 ');
// "0830" -> "08/30" while typing.
const formatExpiry = (v) => {
  const d = String(v).replace(/\D/g, '').slice(0, 4);
  return d.length > 2 ? `${d.slice(0, 2)}/${d.slice(2)}` : d;
};

// The card as it is typed, so the customer sees what they entered. Decorative: the fields are the real input.
function CardPreview({ number, name, expiry }) {
  const digits = cardDigits(number).replace(/\D/g, '').slice(0, 19);
  const shown = (digits + '•'.repeat(Math.max(0, 16 - digits.length))).replace(/(.{4})(?=.)/g, '$1 ');
  const brand = cardBrand(digits);
  return (
    <div aria-hidden="true" className="on-night flex aspect-[1.586] w-full max-w-[19rem] flex-col justify-between rounded-xl bg-gradient-to-br from-primary-950 via-primary-900 to-primary-700 p-5 text-paper shadow-pop">
      <div className="flex items-start justify-between">
        <span className="h-7 w-10 rounded-md bg-gradient-to-br from-accent-200 to-accent-400" />
        <span className="text-[0.65rem] font-semibold uppercase tracking-[0.22em]">{brand === 'Card' ? '' : brand}</span>
      </div>
      <p className="font-mono text-[1.05rem] tracking-[0.12em] tabular-nums">{shown}</p>
      <div className="flex justify-between gap-4 text-[0.55rem] uppercase tracking-[0.22em] text-primary-200">
        <span className="min-w-0">
          {tx('Name on card')}
          <span className="mt-0.5 block truncate text-xs normal-case tracking-normal text-paper">{name || tx('Your name')}</span>
        </span>
        <span className="shrink-0 text-end">
          {tx('Expires')}
          <span className="mt-0.5 block font-mono text-xs tracking-normal text-paper">{expiry || 'MM/YY'}</span>
        </span>
      </div>
    </div>
  );
}

// The card form (CARD_PAYMENTS=demo). The server checks the card again, records the payment and confirms the
// booking; no money is taken and only the brand and last 4 digits are kept.
// path: '/payments/card' (with body.reference) or '/pay/<token>/card'. onPaid(response) after the 201.
export function CardForm({ amount, path, body = {}, onPaid }) {
  const form = useApiForm(cardDetailsSchema, { cardholder: '', cardNumber: '', expiry: '', cvc: '' });
  const [cardholder, cardNumber, expiry] = form.watch(['cardholder', 'cardNumber', 'expiry']);
  const onSubmit = form.submit(async (values) => onPaid(await api(path, { method: 'POST', body: { ...body, ...values } })));
  // Reformat as the customer types, then let react-hook-form read the new value.
  const formatted = (name, format) => {
    const field = form.register(name);
    return {
      ...field,
      onChange: (e) => {
        e.target.value = format(e.target.value);
        return field.onChange(e);
      },
    };
  };
  const amex = cardBrand(cardNumber) === 'American Express';
  const busy = form.formState.isSubmitting;
  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-6 md:grid-cols-[auto_1fr] md:items-start">
      <div className="hidden md:block md:w-[19rem]">
        <CardPreview number={cardNumber} name={cardholder} expiry={expiry} />
      </div>
      <div className="space-y-4">
        <FormError form={form} />
        <Input label={tx('Name on card')} autoComplete="off" required error={fieldError(form, 'cardholder')} {...form.register('cardholder')} />
        <Input
          label={tx('Card number')}
          inputMode="numeric"
          autoComplete="off"
          placeholder="1234 5678 9012 3456"
          required
          error={fieldError(form, 'cardNumber')}
          {...formatted('cardNumber', formatCardNumber)}
        />
        <div className="grid grid-cols-2 gap-4">
          <Input label={tx('Expiry')} inputMode="numeric" autoComplete="off" placeholder="MM/YY" maxLength={5} required error={fieldError(form, 'expiry')} {...formatted('expiry', formatExpiry)} />
          <Input
            label={tx('Security code')}
            inputMode="numeric"
            autoComplete="off"
            placeholder={amex ? tx('4 digits') : tx('3 digits')}
            maxLength={4}
            required
            error={fieldError(form, 'cvc')}
            {...formatted('cvc', (v) => v.replace(/\D/g, '').slice(0, 4))}
          />
        </div>
        <Button type="submit" variant="accent" className="w-full" loading={busy}>
          {tx('Pay {{amount}}', { amount: formatPrice(amount) })}
        </Button>
        <p className="text-xs text-primary-500">
          {tx('Demo payment: no real money is taken. Use 4242 4242 4242 4242 with any future date and any 3-digit code; 4000 0000 0000 0002 shows a declined card.')}
        </p>
      </div>
    </form>
  );
}

// Seconds left on the hold, counting down from what the server said (holdSecondsLeft).
export function useCountdown(startSeconds) {
  const [left, setLeft] = useState(startSeconds);
  useEffect(() => {
    setLeft(startSeconds);
    if (!startSeconds) return undefined;
    const started = Date.now();
    const timer = setInterval(() => {
      const next = Math.max(0, startSeconds - Math.floor((Date.now() - started) / 1000));
      setLeft(next);
      if (next === 0) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [startSeconds]);
  return left;
}

export const mmss = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

// The local clock time the hold ends, for "You can try again until 10:15".
export const holdEndsAt = (secondsLeft) =>
  new Date(Date.now() + secondsLeft * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });

// "Pay by card": asks the server for a Stripe Checkout page and goes there. Card numbers are typed on Stripe's
// page only; BBTMS never sees them (FR-PAY-01).
export function PayButton({ reference, label = tx('Pay by card'), disabled }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await api('/payments/checkout', { method: 'POST', body: { reference } });
      window.location.assign(url);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  };
  return (
    <div className="space-y-3">
      {error && <Alert tone="danger" title={tx('We could not start the payment')}>{error}</Alert>}
      <Button variant="accent" className="w-full" loading={busy} disabled={disabled} onClick={pay}>
        {label}
      </Button>
    </div>
  );
}
