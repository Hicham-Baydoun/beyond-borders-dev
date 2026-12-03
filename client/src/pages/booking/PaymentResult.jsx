// /payment/success and /payment/cancelled: where Stripe sends the customer back (FR-PAY-03).
// The browser never confirms anything: the success page asks the server until the signed webhook has confirmed
// the booking, every second at first (NFR-PER-02: "Confirmed" within 5 s of the payment result), then slower.
import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import BookingSteps from './BookingSteps.jsx';
import { Alert, Button, Spinner } from '../../components/ui';
import { useBooking } from './BookingSummary.jsx';
import { PayButton, holdEndsAt } from './payment.jsx';
import { pollDelay } from '../../lib/poll.js';
import { tx } from '../../lib/text.js';

// After a minute the page says it is taking longer than usual, and keeps checking.
const SLOW_AFTER_MS = 60_000;

function Waiting({ reference }) {
  const [booking, setBooking] = useState(null);
  const [error, setError] = useState(null);
  const [gaveUp, setGaveUp] = useState(false);

  useEffect(() => {
    const started = Date.now();
    let timer;
    const check = async () => {
      try {
        const { booking: b } = await api(`/bookings/${reference}`);
        setBooking(b);
        if (b.status !== 'PENDING') return;
      } catch (err) {
        setError(err.message);
        return;
      }
      const elapsed = Date.now() - started;
      if (elapsed > SLOW_AFTER_MS) setGaveUp(true);
      timer = setTimeout(check, pollDelay(elapsed));
    };
    check();
    return () => clearTimeout(timer);
  }, [reference]);

  if (error) return <Alert tone="danger" title={tx('We could not check your booking')}>{error}</Alert>;
  if (booking?.status === 'CONFIRMED') {
    return (
      <Alert tone="success" title={tx('Payment received. Your booking is confirmed.')} action={<Button size="sm" to={`/bookings/${reference}`}>{tx('See my booking')}</Button>}>
        {tx('Your reference is')} <strong>{reference}</strong>{tx('. Your invoice and itinerary will arrive by email.')}
      </Alert>
    );
  }
  if (booking && booking.status !== 'PENDING') {
    return (
      <Alert tone="warning" title={tx('This booking could not be confirmed')} action={<Button size="sm" variant="secondary" to={`/bookings/${reference}`}>{tx('See the booking')}</Button>}>
        {tx('If you were charged, the payment is refunded automatically. Contact us if you have questions.')}
      </Alert>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex items-center gap-3">
        <Spinner label="" />
        <p className="text-lg">{tx('We are waiting for confirmation from the payment provider.')}</p>
      </div>
      {gaveUp && (
        <Alert tone="info" title={tx('This is taking longer than usual')}>
          {tx('You don\'t need to pay again. Check')} <Link className="font-semibold underline" to={`/bookings/${reference}`}>{tx('your booking')}</Link> {tx('in a few minutes.')}
        </Alert>
      )}
    </div>
  );
}

function Cancelled({ reference }) {
  const { loading, error, booking } = useBooking(reference);
  if (loading) return <Spinner label={tx('Loading your booking')} />;
  if (error) return <Alert tone="danger" title={tx('We could not find this booking')}>{error}</Alert>;
  if (booking.status !== 'PENDING' || !booking.holdActive) {
    return (
      <Alert tone="warning" title={tx('Your payment did not go through')} action={<Button size="sm" variant="secondary" to={`/bookings/${reference}`}>{tx('See the booking')}</Button>}>
        {tx('The time to pay for this booking has ended. You can book the trip again.')}
      </Alert>
    );
  }
  return (
    <div className="max-w-md space-y-4">
      <Alert tone="warning" title={tx('Your payment did not go through')}>
        {tx('You can try again until {{holdSecondsLeft}}.', { holdSecondsLeft: holdEndsAt(booking.holdSecondsLeft) })}
      </Alert>
      <PayButton reference={reference} label={tx('Pay again')} />
    </div>
  );
}

export default function PaymentResult({ outcome }) {
  const [params] = useSearchParams();
  const reference = (params.get('ref') ?? '').toUpperCase();
  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{tx('Booking {{reference}}', { reference })}</p>
        <h1 className="mt-2 text-4xl">{outcome === 'success' ? tx('Thank you') : tx('Payment not completed')}</h1>
      </header>
      <BookingSteps current={2} />
      {!/^[A-Z0-9]{6}$/.test(reference) ? (
        <Alert tone="danger" title={tx('This link is missing the booking reference')}>{tx('Open the booking from your account instead.')}</Alert>
      ) : outcome === 'success' ? (
        <Waiting reference={reference} />
      ) : (
        <Cancelled reference={reference} />
      )}
    </div>
  );
}
