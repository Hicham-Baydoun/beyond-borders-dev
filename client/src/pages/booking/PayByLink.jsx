// ENH-06 (KAN-111): /pay/:token, the payment link an agent emailed. No login: the token pays this one booking until
// its hold ends. CARD_PAYMENTS=demo: the card form on this page. CARD_PAYMENTS=stripe: "Pay by card" opens Stripe
// Checkout and the booking is confirmed only by Stripe's signed webhook; /pay/done is where Stripe sends them back.
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatRange } from '../../lib/format.js';
import { Alert, Button, EmptyState, Spinner, formatPrice } from '../../components/ui';
import { CardForm, mmss, useCountdown, usePaymentOptions } from './payment.jsx';
import { tx } from '../../lib/text.js';

function Countdown({ seconds }) {
  const left = useCountdown(seconds);
  return (
    <p className="font-sans text-lg tabular-nums" role="timer" aria-live="off">
      {left > 0 ? (
        <>
          {tx('Places held for')}
          <strong>
            {left > 3600 ? tx('{{value}} h {{value2}} min', { value: Math.floor(left / 3600), value2: Math.floor((left % 3600) / 60) }) : mmss(left)}
          </strong>
        </>
      ) : (
        tx('The time to pay has ended.')
      )}
    </p>
  );
}

export default function PayByLink() {
  const { token } = useParams();
  const [state, setState] = useState({ loading: true, error: null, booking: null });
  const [attempt, setAttempt] = useState(0);
  const [paying, setPaying] = useState({ busy: false, error: null });
  const [paid, setPaid] = useState(null);
  const options = usePaymentOptions();

  useEffect(() => {
    let live = true;
    setState({ loading: true, error: null, booking: null });
    api(`/pay/${encodeURIComponent(token)}`)
      .then((r) => live && setState({ loading: false, error: null, booking: r?.booking }))
      // refused: the server said no (unknown, used or expired link), so trying again can't help.
      .catch((err) => live && setState({ loading: false, error: err.message, refused: err.status >= 400 && err.status < 500, booking: null }));
    return () => {
      live = false;
    };
  }, [token, attempt]);

  const pay = async () => {
    setPaying({ busy: true, error: null });
    try {
      const r = await api(`/pay/${encodeURIComponent(token)}/checkout`, { method: 'POST' });
      window.location.assign(r.url);
    } catch (err) {
      setPaying({ busy: false, error: err.message });
    }
  };

  if (state.loading)
    return (
      <div className="flex justify-center py-16">
        <Spinner label={tx('Loading your booking')} />
      </div>
    );
  if (state.error)
    return (
      <Alert
        tone="warning"
        title={state.refused ? tx('This link can\'t be used') : tx('We could not load your booking')}
        action={
          state.refused ? null : (
            <Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}>
              {tx('Try again')}
            </Button>
          )
        }
      >
        {state.error}
      </Alert>
    );

  const b = state.booking;
  if (!b || Object.keys(b).length === 0)
    return (
      <EmptyState title={tx('No booking details available')}>
        {tx('Your booking and payment details will appear here when you open a payment link for a booking. Contact the agency if you need a new link.')}
      </EmptyState>
    );
  return (
    <div className="mx-auto max-w-2xl space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{tx('Booking {{reference}}', { reference: b.reference })}</p>
        <h1 className="mt-2 text-4xl">{b.trip.title}</h1>
        <p className="mt-2 text-primary-600">
          {b.trip.destination.name}, {b.trip.destination.country} ·{' '}
          {formatRange(b.trip.departureDate, b.trip.returnDate)}
        </p>
      </header>

      <section aria-labelledby="summary-title" className="space-y-3 border border-primary-900/10 bg-surface p-6">
        <h2 id="summary-title" className="text-2xl">
          {tx('Your booking')}
        </h2>
        <p className="text-sm text-primary-600">
          {tx('For {{customerName}}. Travelers: {{value}}.', { customerName: b.customerName, value: b.travelers.join(', ') })}
        </p>
        <dl className="space-y-1 text-sm">
          {b.priceLines.map((l) => (
            <div key={`${l.category}-${l.label}`} className="flex justify-between gap-3">
              <dt className="text-primary-600">{l.category === 'PROMO' ? l.label : `${tx(l.label)} × ${l.count}`}</dt>
              <dd className="tabular-nums">{formatPrice(l.amount)}</dd>
            </div>
          ))}
          <div className="flex justify-between gap-3 border-t border-primary-900/10 pt-2 text-base">
            <dt className="font-semibold">{tx('Total')}</dt>
            <dd className="font-sans text-2xl font-semibold tabular-nums">{formatPrice(b.totalPrice)}</dd>
          </div>
        </dl>
      </section>

      <section aria-labelledby="pay-title" className="space-y-4 border border-accent-600/30 bg-accent-50/40 p-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="pay-title" className="text-2xl">
            {tx('Pay to confirm')}
          </h2>
          {!paid && <Countdown seconds={b.holdSecondsLeft} />}
        </div>
        {paid ? (
          <Alert tone="success" title={tx('Payment received. Booking {{reference}} is confirmed.', { reference: b.reference })}>
            {tx('The confirmation, the invoice and the itinerary are on their way to your email.')}
          </Alert>
        ) : !options ? (
          <Spinner label={tx('Loading the payment options')} />
        ) : options.card === 'stripe' ? (
          <>
            <p className="text-sm text-primary-600">
              {tx('You pay {{totalPrice}} by card on our payment provider\'s secure page. You don\'t need an account. The booking is confirmed as soon as they tell us the payment went through.', { totalPrice: formatPrice(b.totalPrice) })}
            </p>
            {paying.error && <Alert tone="danger" title={paying.error} />}
            <Button onClick={pay} loading={paying.busy}>
              {tx('Pay by card')}
            </Button>
          </>
        ) : (
          <>
            <p className="text-sm text-primary-600">
              {tx('You pay the full {{totalPrice}} by card. You don\'t need an account. The booking is confirmed as soon as the card is accepted.', { totalPrice: formatPrice(b.totalPrice) })}
            </p>
            <CardForm amount={b.totalPrice} path={`/pay/${encodeURIComponent(token)}/card`} onPaid={setPaid} />
          </>
        )}
      </section>
    </div>
  );
}

export function PayByLinkDone() {
  const [params] = useSearchParams();
  const cancelled = params.get('cancelled') === '1';
  const ref = params.get('ref');
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <h1 className="text-4xl">{cancelled ? tx('Payment not made') : tx('Thank you')}</h1>
      {cancelled ? (
        <p className="text-primary-700">
          {tx('Nothing was charged. You can go back to the link in your email and pay while the places are still held.')}
        </p>
      ) : (
        <p className="text-primary-700">
          {tx('Your payment {{value}}is being confirmed by our payment provider. You will receive the confirmation, the invoice and the itinerary by email in a few moments.', { value: ref ? tx('for booking {{ref}} ', { ref }) : '' })}
        </p>
      )}
      <Button variant="secondary" to="/">
        {tx('Back to Beyond Borders')}
      </Button>
    </div>
  );
}
