// ENH-08 (KAN-113): /saved-trips, the trips a customer saved with the heart, each with its next departure and
// today's price, and an alerts switch (an email for new dates or a lower price, at most one a week per trip).
// Trips taken off the site leave the list with a short note.
// Also /saved-trips/alerts-off, the "Stop alerts" link of an alert email: it works without logging in.
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { savedTripStopAlertsSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { formatRange } from '../../lib/format.js';
import { useSavedTrips } from '../../lib/savedTrips.jsx';
import { HeartIcon } from '../../components/SaveTripButton.jsx';
import { Alert, Badge, Button, Checkbox, EmptyState, Spinner, formatPrice, useToast } from '../../components/ui';
import { tx } from '../../lib/text.js';

function SavedTripCard({ trip, onRemoved, onChanged }) {
  const toast = useToast();
  const savedTrips = useSavedTrips();
  const [busy, setBusy] = useState(null); // 'alerts' | 'remove'
  const next = trip.nextDeparture;
  const price = trip.fromPrice;

  const setAlerts = async (alerts) => {
    setBusy('alerts');
    try {
      const r = await api(`/saved-trips/${trip.packageId}`, { method: 'PATCH', body: { alerts } });
      onChanged({ ...trip, alerts: r.trip.alerts });
      toast.success(alerts ? tx('Alerts on') : tx('Alerts off'), alerts ? tx('We will email you about new dates and price drops for {{title}}.', { title: trip.title }) : undefined);
    } catch (err) {
      toast.error('Not changed', err.message);
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    setBusy('remove');
    try {
      await savedTrips.toggle(trip.packageId, true);
      onRemoved(trip.packageId);
      toast.success(tx('Removed from your saved trips'));
    } catch (err) {
      toast.error('Not removed', err.message);
      setBusy(null);
    }
  };

  return (
    <li className="flex flex-col overflow-hidden border border-primary-900/10 bg-surface">
      <Link to={`/packages/${trip.packageId}`} className="group block aspect-[16/9] bg-primary-100" tabIndex={-1} aria-hidden="true">
        {trip.photoUrl ? (
          <img src={trip.photoUrl} alt="" loading="lazy" className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-[1.03]" />
        ) : (
          <div className="flex h-full items-center justify-center text-4xl text-primary-300">✈</div>
        )}
      </Link>
      <div className="flex flex-1 flex-col gap-3 p-5">
        <div className="min-w-0">
          <p className="eyebrow text-accent-700">{trip.destination.name}, {trip.destination.country}</p>
          <h2 className="mt-1 break-words font-display text-2xl text-primary-900">
            <Link to={`/packages/${trip.packageId}`} className="hover:text-accent-700">{trip.title}</Link>
          </h2>
          <p className="mt-1 text-sm text-primary-600">
            {next ? (
              <>
                {tx('Next departure: {{departureDate}} · {{value}}', { departureDate: formatRange(next.departureDate, next.returnDate), value: next.placesLeft > 0 ? `${next.placesLeft} ${next.placesLeft === 1 ? tx('place') : tx('places')} left` : tx('full') })}
              </>
            ) : (
              tx('No upcoming dates yet. Turn on alerts to hear when one is added.')
            )}
          </p>
        </div>
        <p>
          <span className="text-sm text-primary-600">{tx('From')} </span>
          {price.oldPrice && <span className="me-2 text-sm text-primary-500 line-through">{formatPrice(price.oldPrice)}</span>}
          <span className="font-sans text-2xl font-semibold tabular-nums text-primary-900">{formatPrice(price.pricePerPerson)}</span>
          <span className="ms-1 text-xs text-primary-500">{tx('per person')}</span>
          {price.discountPercent > 0 && <Badge tone="success" className="ms-2">{tx('{{discountPercent}}% off', { discountPercent: price.discountPercent })}</Badge>}
        </p>
        <Checkbox
          label={tx('Email me about new dates and price drops')}
          description={tx('At most one email a week for this trip.')}
          checked={trip.alerts}
          disabled={busy !== null}
          onChange={(e) => setAlerts(e.target.checked)}
        />
        <div className="mt-auto flex flex-wrap gap-2 pt-2">
          <Button size="sm" to={`/packages/${trip.packageId}`}>{tx('See dates')}</Button>
          <Button size="sm" variant="secondary" loading={busy === 'remove'} disabled={busy !== null} onClick={remove}>
            <HeartIcon filled className="h-4 w-4 text-danger-600" /> {tx('Remove')}
          </Button>
        </div>
      </div>
    </li>
  );
}

export default function SavedTrips() {
  const toast = useToast();
  const savedTrips = useSavedTrips();
  const [state, setState] = useState({ loading: true, error: null, trips: [], gone: [] });
  const [clearing, setClearing] = useState(false);
  // Only the latest load counts: an older one that answers late never replaces a newer list.
  const latest = useRef(0);

  const load = useCallback(() => {
    const mine = (latest.current += 1);
    setState((s) => ({ ...s, loading: true, error: null }));
    api('/saved-trips')
      .then((r) => mine === latest.current && setState({ loading: false, error: null, trips: r.trips, gone: r.gone }))
      .catch((err) => mine === latest.current && setState((s) => ({ ...s, loading: false, error: err.message })));
  }, []);
  useEffect(load, [load]);

  const removed = (packageId) => setState((s) => ({ ...s, trips: s.trips.filter((t) => t.packageId !== packageId) }));
  const changed = (trip) => setState((s) => ({ ...s, trips: s.trips.map((t) => (t.packageId === trip.packageId ? trip : t)) }));

  // Trips taken off the site: "Remove" drops them from the list for good.
  const clearGone = async () => {
    setClearing(true);
    try {
      await Promise.all(state.gone.map((g) => api(`/saved-trips/${g.packageId}`, { method: 'DELETE' })));
      setState((s) => ({ ...s, gone: [] }));
      savedTrips.refresh();
    } catch (err) {
      toast.error('Not removed', err.message);
    } finally {
      setClearing(false);
    }
  };

  const goneNames = state.gone.map((g) => g.title ?? tx('A trip')).join(', ');
  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{tx('Your trips')}</p>
        <h1 className="mt-2 text-4xl">{tx('Saved trips')}</h1>
        <p className="mt-2 max-w-2xl text-primary-600">{tx('Trips you saved with the heart. Turn on alerts to get an email when a trip gets a new date or a lower price.')}</p>
      </header>

      {state.gone.length > 0 && (
        <Alert
          tone="info"
          title={state.gone.length === 1 ? tx('A saved trip is no longer offered') : tx('Some saved trips are no longer offered')}
          action={<Button size="sm" variant="secondary" loading={clearing} onClick={clearGone}>{tx('Remove from my list')}</Button>}
        >
          {tx('{{goneNames}} {{value}} taken off the site, so {{value2}} your saved trips and sends no alerts.', { goneNames, value: state.gone.length === 1 ? tx('was') : tx('were'), value2: state.gone.length === 1 ? tx('it left') : tx('they left') })}
        </Alert>
      )}

      {state.loading && state.trips.length === 0 && <div className="flex justify-center py-16"><Spinner label={tx('Loading your saved trips')} /></div>}
      {state.error && (
        <Alert tone="danger" title={tx('We could not load your saved trips')} action={<Button size="sm" variant="secondary" onClick={load}>{tx('Try again')}</Button>}>
          {state.error}
        </Alert>
      )}

      {!state.loading && !state.error && state.trips.length === 0 && (
        <EmptyState icon="♡" title={tx('No saved trips yet')} action={<Button to="/search">{tx('Explore trips')}</Button>}>
          {tx('Tap the heart on a trip to keep it here and compare it later.')}
        </EmptyState>
      )}

      {state.trips.length > 0 && (
        <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {state.trips.map((t) => <SavedTripCard key={t.packageId} trip={t} onRemoved={removed} onChanged={changed} />)}
        </ul>
      )}
    </div>
  );
}

// /saved-trips/alerts-off?id=..&t=.. (the email's "Stop alerts" link): turns that trip's alerts off at once.
export function StopAlerts() {
  const [params] = useSearchParams();
  const [state, setState] = useState({ loading: true, error: null, message: null });
  const id = params.get('id') ?? undefined;
  const token = params.get('t') ?? undefined;

  useEffect(() => {
    // A link cut short by the mail app: say so without asking the server.
    const link = savedTripStopAlertsSchema.safeParse({ id, token });
    if (!link.success) {
      setState({ loading: false, error: link.error.issues[0].message, message: null });
      return undefined;
    }
    let current = true;
    api('/saved-trips/alerts-off', { method: 'POST', body: link.data })
      .then((r) => current && setState({ loading: false, error: null, message: r.message }))
      .catch((err) => current && setState({ loading: false, error: err.message, message: null }));
    return () => {
      current = false;
    };
  }, [id, token]);

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Saved trips')}</p>
        <h1 className="mt-2 text-4xl">{tx('Saved trip alerts')}</h1>
      </header>
      {state.loading && <Spinner label={tx('Turning alerts off')} />}
      {state.message && <Alert tone="success" title={tx('Done')}>{state.message}</Alert>}
      {state.error && <Alert tone="danger" title={tx('Alerts were not changed')}>{state.error}</Alert>}
      {!state.loading && (
        <div className="flex flex-wrap gap-2">
          <Button to="/saved-trips">{tx('My saved trips')}</Button>
          <Button variant="secondary" to="/search">{tx('Explore trips')}</Button>
        </div>
      )}
    </div>
  );
}
