// /bookings/:ref: the customer's booking. While held: the 15-minute countdown and two ways to pay: the card form (or,
// with CARD_PAYMENTS=stripe, "Pay by card" to Stripe Checkout), or cash at a branch confirmed with the staff's code.
// Afterwards: payments and refunds, traveler changes until 7 days before departure (FR-BKG-05) and cancelling
// with the refund shown first (FR-BKG-06). The status only changes on the server (FR-PAY-03, FR-BKG-10).
import { useCallback, useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import BookingSteps from './BookingSteps.jsx';
import { formatDay, formatRange } from '../../lib/format.js';
import { Alert, BookingStatusBadge, Button, Spinner, Table, formatPrice, useToast } from '../../components/ui';
import { CancelBookingDialog, DocumentsSection, EditTravelersDialog, PaymentsTable } from './BookingActions.jsx';
import { ReviewSection } from './Review.jsx';
import { CardForm, PayButton, mmss, useCountdown, usePaymentOptions } from './payment.jsx';
import CashPayment, { useCash } from './CashPayment.jsx';

export function useBooking(reference) {
  const [state, setState] = useState({ loading: true, error: null, booking: null });
  const load = useCallback(
    () =>
      api(`/bookings/${reference}`)
        .then((r) => setState({ loading: false, error: null, booking: r.booking }))
        .catch((err) => setState({ loading: false, error: err.message, booking: null })),
    [reference],
  );
  useEffect(() => {
    load();
  }, [load]);
  return { ...state, reload: load };
}

// ENH-02/03: true when someone pays a child or infant price, or there is a single room; all-adult bookings without
// single rooms look as before.
export const hasAgePrices = (booking) => booking.travelers.some((t) => t.priceCategory && t.priceCategory !== 'ADULT');
export const hasPriceLines = (booking) => (booking.priceLines ?? []).some((l) => l.category !== 'ADULT');
const CATEGORY = { ADULT: 'Adult', CHILD: 'Child', INFANT: 'Infant' };
const ROOM = { DOUBLE: 'Double', TWIN: 'Twin', SINGLE: 'Single' };

// Shared with the staff booking page. The price column appears only when there are age prices.
export function travelerColumns(booking) {
  return [
    { key: 'fullName', header: 'Traveler', render: (t) => <span className="font-medium text-primary-900">{t.fullName}</span> },
    { key: 'dateOfBirth', header: 'Date of birth', render: (t) => formatDay(t.dateOfBirth) },
    { key: 'passportNo', header: 'Passport', render: (t) => <span className="font-mono">{t.passportNo}</span> },
    { key: 'passportExpiry', header: 'Passport expiry', render: (t) => formatDay(t.passportExpiry) },
    ...(booking.travelers.some((t) => t.roomNo) ? [{ key: 'room', header: 'Room', render: (t) => (t.roomNo ? `${t.roomNo}, ${ROOM[t.roomType]}` : '-') }] : []),
    ...(hasAgePrices(booking)
      ? [{ key: 'price', header: 'Price', align: 'right', render: (t) => <span className="tabular-nums">{CATEGORY[t.priceCategory]}, {formatPrice(t.price)}</span> }]
      : []),
  ];
}

// "Adult × 2  $1,300 · Child (2-11) × 1  $487.50 ...", for the price card of a booking with age prices.
export function PriceLines({ booking }) {
  return (
    <ul className="mt-2 space-y-1 text-sm">
      {booking.priceLines.map((l) => (
        <li key={`${l.category}-${l.unitPrice}`} className="flex justify-between gap-3">
          <span className="text-primary-600">{l.category === 'PROMO' ? l.label : `${l.label} × ${l.count}`}</span>
          <span className="tabular-nums">{formatPrice(l.amount)}</span>
        </li>
      ))}
    </ul>
  );
}

function CardPayment({ booking, onPaid }) {
  const options = usePaymentOptions();
  if (!options) return <Spinner label="Loading the payment options" />;
  if (options.card === 'stripe') {
    return (
      <>
        <p className="text-sm text-primary-600">
          You pay {formatPrice(booking.totalPrice)} by card on our payment provider&apos;s secure page. Your booking is confirmed as soon as they tell us the payment went through.
        </p>
        <PayButton reference={booking.reference} />
      </>
    );
  }
  return (
    <>
      <p className="text-sm text-primary-600">You pay the full {formatPrice(booking.totalPrice)} now. Your booking is confirmed as soon as the card is accepted.</p>
      <CardForm amount={booking.totalPrice} path="/payments/card" body={{ reference: booking.reference }} onPaid={onPaid} />
    </>
  );
}

const PAY_TABS = [
  { id: 'card', label: 'Card' },
  { id: 'cash', label: 'Cash at a branch' },
];

// Card, or cash at a branch (the staff there type a one-time code on this screen). A customer already waiting at a
// branch counter comes back to the cash tab.
function PaySection({ booking, onPaid, onChanged }) {
  if (booking.status !== 'PENDING') return null;
  return <PayOptions booking={booking} onPaid={onPaid} onChanged={onChanged} />;
}

function PayOptions({ booking, onPaid, onChanged }) {
  const left = useCountdown(booking.holdSecondsLeft);
  const cash = useCash(booking.reference, onChanged);
  const [tab, setTab] = useState(null);
  const shown = tab ?? (cash.data?.request ? 'cash' : 'card');
  if (left === 0) {
    return (
      <Alert tone="warning" title="The time to pay has ended" action={<Button size="sm" variant="secondary" to={`/packages/${booking.departure.package.id}`}>Book again</Button>}>
        Your places were released. You can book the same trip again if there is still room.
      </Alert>
    );
  }
  return (
    <section className="space-y-4 border border-accent-600/30 bg-accent-50/40 p-6" aria-labelledby="pay-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="pay-title" className="text-2xl">Pay to confirm</h2>
        <p className="font-sans text-lg tabular-nums" role="timer" aria-live="off">
          Places held for <strong>{mmss(left)}</strong>
        </p>
      </div>
      <div role="group" aria-label="How to pay" className="flex flex-wrap gap-2">
        {PAY_TABS.map((t) => (
          <Button key={t.id} size="sm" variant={shown === t.id ? 'primary' : 'secondary'} aria-pressed={shown === t.id} onClick={() => setTab(t.id)}>
            {t.label}
          </Button>
        ))}
      </div>
      {shown === 'card' ? (
        <CardPayment booking={booking} onPaid={onPaid} />
      ) : (
        <CashPayment booking={booking} secondsLeft={left} cash={cash} onPaid={onPaid} />
      )}
    </section>
  );
}

export default function BookingSummary() {
  const { ref } = useParams();
  const { loading, error, booking, reload } = useBooking(ref);
  // ENH-09 (KAN-114): the star clicked in the "How was your trip?" email (?rate=1..5#review).
  const [params] = useSearchParams();
  const rate = /^[1-5]$/.test(params.get('rate') ?? '') ? params.get('rate') : '';
  const toast = useToast();
  const [dialog, setDialog] = useState(null); // 'cancel' | 'travelers'

  if (loading) return <div className="flex justify-center py-16"><Spinner label="Loading your booking" /></div>;
  if (error) return <Alert tone="danger" title="We could not show this booking">{error}</Alert>;

  const d = booking.departure;
  return (
    <div className="space-y-8">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow text-accent-700">Booking {booking.reference}</p>
          <h1 className="mt-2 text-4xl">{d.package.title}</h1>
          <p className="mt-2 text-primary-600">
            {d.package.destination.name}, {d.package.destination.country} · {formatRange(d.departureDate, d.returnDate)}
          </p>
        </div>
        <BookingStatusBadge status={booking.status} />
      </header>

      {booking.status === 'PENDING' && <BookingSteps current={1} />}

      {booking.status === 'CONFIRMED' && (
        <Alert tone="success" title="Your booking is confirmed">
          Keep your reference <strong>{booking.reference}</strong>. Your invoice and itinerary are below and in your email.
        </Alert>
      )}

      {booking.status === 'CANCELLED' && (
        <Alert tone="warning" title="This booking is cancelled">
          {booking.cancelReason ? `Reason: ${booking.cancelReason}. ` : ''}Any refund appears below and is paid back the same way you paid.
        </Alert>
      )}

      <PaySection
        booking={booking}
        onPaid={(r) => {
          toast.success('Payment received', r.message);
          reload();
        }}
        onChanged={reload}
      />

      {(booking.canEditTravelers || booking.canCancel) && (
        <div className="flex flex-wrap gap-3">
          {booking.canEditTravelers && <Button variant="secondary" onClick={() => setDialog('travelers')}>Change traveler details</Button>}
          {booking.canCancel && <Button variant="ghost" onClick={() => setDialog('cancel')}>Cancel booking</Button>}
        </div>
      )}
      {!booking.canEditTravelers && booking.status === 'CONFIRMED' && booking.daysBefore >= 0 && (
        <p className="text-sm text-primary-600">Traveler details can be changed until 7 days before departure. For a change now, please call the agency.</p>
      )}

      <section aria-labelledby="price-title" className="grid gap-6 sm:grid-cols-3">
        <h2 id="price-title" className="sr-only">Price</h2>
        {hasPriceLines(booking) ? (
          <div className="border border-primary-900/10 bg-surface p-5">
            <span className="block text-sm text-primary-600">Price</span>
            <PriceLines booking={booking} />
          </div>
        ) : (
          <p className="border border-primary-900/10 bg-surface p-5">
            <span className="block text-sm text-primary-600">Per person</span>
            <span className="font-sans text-2xl font-semibold tabular-nums">{formatPrice(booking.pricePerPerson)}</span>
          </p>
        )}
        <p className="border border-primary-900/10 bg-surface p-5">
          <span className="block text-sm text-primary-600">Travelers</span>
          <span className="font-sans text-2xl font-semibold tabular-nums">{booking.travelers.length}</span>
        </p>
        <p className="border border-primary-900/10 bg-surface p-5">
          <span className="block text-sm text-primary-600">Total</span>
          <span className="font-sans text-2xl font-semibold tabular-nums">{formatPrice(booking.totalPrice)}</span>
        </p>
      </section>

      <Table columns={travelerColumns(booking)} rows={booking.travelers} caption="Travelers" />

      {['CONFIRMED', 'COMPLETED', 'CANCELLED', 'REFUNDED'].includes(booking.status) && <DocumentsSection booking={booking} />}

      {booking.status === 'COMPLETED' && <ReviewSection reference={booking.reference} initialRating={rate} />}

      {booking.payments.length > 0 && (
        <section className="space-y-3" aria-labelledby="payments-title">
          <h2 id="payments-title" className="text-2xl">Payments</h2>
          <PaymentsTable payments={booking.payments} />
        </section>
      )}

      {dialog === 'cancel' && (
        <CancelBookingDialog
          booking={booking}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            setDialog(null);
            toast.success('Booking cancelled', r.message);
            reload();
          }}
        />
      )}
      {dialog === 'travelers' && (
        <EditTravelersDialog
          booking={booking}
          onClose={() => setDialog(null)}
          onDone={(r) => {
            setDialog(null);
            toast.success('Travelers saved', r.message);
            reload();
          }}
        />
      )}
    </div>
  );
}
