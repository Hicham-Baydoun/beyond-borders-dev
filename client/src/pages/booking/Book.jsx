// /book/:departureId: a logged-in customer enters each traveler and holds the places (FR-BKG-01).
// Visitors go to login first and come back to the same departure. The server checks everything again:
// places left (with a row lock), passports valid until the return date, the price (BR-01).
import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { MAX_TRAVELERS, agentBookingCreateSchema, bookingCreateSchema, defaultRooms, isInfant } from '@bb/shared';
import { api } from '../../lib/api.js';
import BookingSteps from './BookingSteps.jsx';
import RoomsStep from './RoomsStep.jsx';
import { useAuth } from '../../lib/auth.jsx';
import { formatRange } from '../../lib/format.js';
import { agePriceNote, bookingTotal } from '../../lib/agePrices.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { addSaved, blankTraveler, removeSaved, roomForMore } from '../../lib/savedTravelers.js';
import { Alert, Button, Checkbox, Input, Select, Spinner, cx, formatPrice } from '../../components/ui';
import { FormError, FormInput, fieldError } from '../../components/ui/FormField.jsx';
import { tx } from '../../lib/text.js';

const countOptions = Array.from({ length: MAX_TRAVELERS }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }));

// savedPassport (ENH-07): the masked number of the saved traveler chosen for this place ("**372"); the passport
// number may then stay empty and the saved one is used.
export function TravelerFields({ form, index, passportHint, savedPassport }) {
  const name = (field) => `travelers.${index}.${field}`;
  const savedHint = savedPassport && tx('Saved passport {{savedPassport}}. Leave empty to use it, or type a new number.', { savedPassport });
  return (
    <fieldset className="border border-primary-900/10 bg-surface p-5">
      <legend className="px-2 font-display text-xl text-primary-900">{tx('Traveler {{value}}', { value: index + 1 })}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormInput form={form} name={name('fullName')} label={tx('Full name, as in the passport')} autoComplete={index === 0 ? 'name' : 'off'} required />
        <FormInput form={form} name={name('dateOfBirth')} label={tx('Date of birth')} type="date" required />
        <FormInput form={form} name={name('passportNo')} label={tx('Passport number')} autoComplete="off" hint={savedHint || passportHint} required={!savedPassport} />
        <FormInput form={form} name={name('passportExpiry')} label={tx('Passport expiry date')} type="date" hint={tx('Must be valid until you come back.')} required />
      </div>
    </fieldset>
  );
}

// Also used by the agent's New booking page (FR-BKG-07): with customerId the booking is made for that customer,
// and onBooked receives the API answer instead of going to the customer's booking page.
export function BookingForm({ departure, initialCount, customerId, branchId, onBooked, holdNote }) {
  const navigate = useNavigate();
  const count = Math.min(Math.max(initialCount, 1), Math.min(MAX_TRAVELERS, departure.placesLeft));
  const travelersInit = Array.from({ length: count }, () => ({ ...blankTraveler }));
  // ENH-03: rooms start as the server's default (pairs in doubles, an odd one out in a single when offered).
  const singlesOffered = departure.singleSupplement != null;
  const roomsFor = (list) => defaultRooms(list, departure.departureDate, singlesOffered);
  const base = { departureId: departure.id, travelers: travelersInit, rooms: roomsFor(travelersInit), extras: [], promoCode: '', saveTravelers: false };
  const form = useApiForm(customerId ? agentBookingCreateSchema : bookingCreateSchema, customerId ? { customerId, ...(branchId && { branchId }), ...base } : base);
  const [travelerCount, setTravelerCount] = useState(count);
  const [roomsChosen, setRoomsChosen] = useState(false); // true once the person changes a room
  const maxCount = Math.min(MAX_TRAVELERS, departure.placesLeft);
  const fields = Array.from({ length: travelerCount }, (_, i) => i);

  // Keeps what was typed for the travelers that stay; adds blank ones or drops the last ones. The rooms start
  // again from the default, because the travelers they listed changed.
  const setTravelers = (next) => {
    form.setValue('travelers', next);
    form.setValue('rooms', roomsFor(next));
    form.clearErrors('travelers');
    setRoomsChosen(false);
    setTravelerCount(next.length);
  };
  const setCount = (e) => {
    const n = Number(e.target.value);
    const current = form.getValues('travelers');
    setTravelers(n > current.length ? [...current, ...Array.from({ length: n - current.length }, () => ({ ...blankTraveler }))] : current.slice(0, n));
  };

  // ENH-07 (KAN-112): the customer's saved travelers (staff: the chosen customer's), as chips above the travelers.
  const saved = useSavedTravelers(customerId);
  const travelersNow = () => form.getValues('travelers').slice(0, travelerCount);
  const savedPassport = (t) => (t?.savedTravelerId ? saved.list.find((s) => s.id === t.savedTravelerId)?.passportNo : undefined);

  const onSubmit = form.submit(async (values) => {
    const r = await api('/bookings', { method: 'POST', body: values });
    if (onBooked) return onBooked(r);
    navigate(`/bookings/${r.booking.reference}`, { replace: true });
  });

  // ENH-02: each traveler's price follows the date of birth typed (adult, child 2-11, infant under 2).
  const watched = form.watch('travelers') ?? [];
  const current = fields.map((i) => watched[i] ?? {});
  const rooms = form.watch('rooms') ?? [];
  const extraIds = form.watch('extras') ?? [];
  const local = bookingTotal(departure, current, rooms, extraIds);
  // ENH-05: with a code, the server prices the booking (it knows the code and BR-01's one-discount rule).
  const appliedCode = form.watch('promoCode') ?? '';
  const promoQuote = usePromoQuote({ departure, travelers: current, rooms, extraIds, code: appliedCode, customerId });
  const priced = promoQuote.quote ? { ...local, lines: promoQuote.quote.priceLines, total: promoQuote.quote.totalPrice, hasAgePrices: true } : local;
  // UI-06 (KAN-131): with a code, the total is the server's. From the moment a traveler, room, extra or the code
  // changes until the new quote arrives, no total is shown: the lines are greyed and the total says it is updating.
  const updating = promoQuote.busy;
  const ageNote = agePriceNote(departure, formatPrice);

  // Until the person picks rooms, a baby's date of birth (no bed needed) updates the default rooms.
  const infants = current.map((t) => isInfant(t, departure.departureDate)).join();
  useEffect(() => {
    if (!roomsChosen) form.setValue('rooms', roomsFor(form.getValues('travelers').slice(0, travelerCount)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [infants, roomsChosen, travelerCount]);

  return (
    <form onSubmit={onSubmit} noValidate className="grid gap-10 lg:grid-cols-[2fr_1fr] lg:items-start">
      <div className="space-y-6">
        <FormError form={form} />
        <Select
          label={tx('Number of travelers')}
          className="max-w-[12rem]"
          value={String(fields.length)}
          onChange={setCount}
          options={countOptions.slice(0, maxCount)}
          hint={tx('{{placesLeft}} {{value}} left on this date', { placesLeft: departure.placesLeft, value: departure.placesLeft === 1 ? tx('place') : tx('places') })}
        />
        <SavedTravelerPicker
          saved={saved}
          chosen={current.map((t) => t.savedTravelerId).filter(Boolean)}
          canAdd={roomForMore(current, maxCount)}
          onAdd={(list) => setTravelers(addSaved(travelersNow(), list, maxCount))}
          onRemove={(id) => setTravelers(removeSaved(travelersNow(), id))}
          error={fieldError(form, 'travelers')}
        />
        {fields.map((i) => <TravelerFields key={i} form={form} index={i} savedPassport={savedPassport(current[i])} />)}
        <Checkbox
          {...form.register('saveTravelers')}
          label={tx('Save these travelers for next time')}
          description={customerId ? tx('They are added to the customer\'s saved travelers, so the next booking takes one click.') : tx('Next time, choose them here instead of typing. You can edit or delete them on your profile page.')}
        />
        <RoomsStep form={form} departure={departure} travelers={current} onChange={() => setRoomsChosen(true)} />
        <ExtrasStep form={form} extras={departure.extras ?? []} travelerCount={fields.length} />
      </div>

      <aside className="space-y-4 border border-primary-900/10 bg-surface p-6 lg:sticky lg:top-6" aria-label={tx('Price summary')}>
        <h2 className="text-2xl">{tx('Summary')}</h2>
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-primary-600">{tx('Price per person')}</dt>
            <dd className="tabular-nums">
              {departure.oldPrice && <span className="me-2 text-primary-500 line-through">{formatPrice(departure.oldPrice)}</span>}
              {formatPrice(departure.pricePerPerson)}
            </dd>
          </div>
          {priced.hasAgePrices || priced.lines.length > 1 ? (
            priced.lines.map((l) => (
              <div key={`${l.category}-${l.label}`} className={cx('flex justify-between gap-4', updating && 'opacity-40')}>
                <dt className="text-primary-600">{l.category === 'PROMO' ? l.label : `${tx(l.label)} × ${l.count}`}</dt>
                <dd className="tabular-nums">{formatPrice(l.amount)}</dd>
              </div>
            ))
          ) : (
            <div className="flex justify-between gap-4">
              <dt className="text-primary-600">{tx('Travelers')}</dt>
              <dd className="tabular-nums">× {fields.length}</dd>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-4 border-t border-primary-900/10 pt-3 text-base" aria-live="polite">
            <dt className="font-semibold">{tx('Total')}</dt>
            <dd className="text-end font-sans text-2xl font-semibold tabular-nums">
              {updating ? (
                <span className="animate-pulse text-sm font-medium text-primary-600">{tx('Updating the price…')}</span>
              ) : (
                formatPrice(priced.total)
              )}
            </dd>
          </div>
        </dl>
        {ageNote && <p className="text-xs text-primary-600">{tx('{{ageNote}}, by age on the departure date.', { ageNote })}</p>}
        <PromoCodeField form={form} quote={promoQuote} />
        <p className="text-xs text-primary-500">{holdNote ?? tx('Your places are held for 15 minutes once you continue. You pay the full amount by card on the next step.')}</p>
        <Button type="submit" className="w-full" loading={form.formState.isSubmitting} disabled={promoQuote.busy}>{customerId ? tx('Hold the places') : tx('Continue to payment')}</Button>
      </aside>
    </form>
  );
}

// ENH-07 (KAN-112): { list, error }. A customer loads their own; an agent (customerId) the customer's.
function useSavedTravelers(customerId) {
  const [state, setState] = useState({ list: [], error: null });
  useEffect(() => {
    let live = true;
    api(customerId ? `/customers/${customerId}/saved-travelers` : '/profile/travelers')
      .then((r) => live && setState({ list: r.travelers, error: null }))
      .catch((err) => live && setState({ list: [], error: err.message }));
    return () => {
      live = false;
    };
  }, [customerId]);
  return state;
}

// "Choose saved travelers": one chip per saved traveler (pressed: it is in the form), and "Add all" for the
// one-click fill. Hidden when there are none.
function SavedTravelerPicker({ saved, chosen, canAdd, onAdd, onRemove, error }) {
  if (saved.error) return <p className="text-sm text-primary-600">{tx('Saved travelers could not be loaded. Type the travelers below.')}</p>;
  if (!saved.list.length) return null;
  const notChosen = saved.list.filter((s) => !chosen.includes(s.id));
  return (
    <fieldset className="space-y-3 border border-primary-900/10 bg-surface p-5">
      <legend className="px-2 font-display text-xl text-primary-900">{tx('Choose saved travelers')}</legend>
      <div className="flex flex-wrap gap-2">
        {saved.list.map((s) => {
          const on = chosen.includes(s.id);
          return (
            // A toggle: the shared Button, filled while the traveler is in the form. Names keep their case.
            <Button
              key={s.id}
              variant={on ? 'primary' : 'secondary'}
              aria-pressed={on}
              disabled={!on && !canAdd}
              onClick={() => (on ? onRemove(s.id) : onAdd([s]))}
              className="max-w-full normal-case tracking-normal"
            >
              <span aria-hidden="true">{on ? '✓' : '+'}</span>
              <span className="truncate text-sm">{s.fullName}</span>
            </Button>
          );
        })}
      </div>
      {saved.list.length > 1 && notChosen.length > 0 && (
        <Button size="sm" variant="secondary" disabled={!canAdd} onClick={() => onAdd(notChosen)}>
          {chosen.length ? tx('Add the other {{length}}', { length: notChosen.length }) : tx('Add all {{length}}', { length: saved.list.length })}
        </Button>
      )}
      {!canAdd && notChosen.length > 0 && <p className="text-xs text-primary-600">{tx('Every place is taken. Remove a traveler to choose another.')}</p>}
      {error && <p role="alert" className="text-sm font-medium text-danger-700">{error}</p>}
    </fieldset>
  );
}

// ENH-05 (KAN-110): the price with a promo code, from POST /bookings/quote, asked again (after a short pause) when
// the travelers, rooms or extras change. The places are only held when the form is sent.
// A quote counts only for the inputs it was made for (`key`): while a new one is asked for, the summary shows the
// local total and the form waits (busy), so a stale total is never shown or submitted.
function usePromoQuote({ departure, travelers, rooms, extraIds, code, customerId }) {
  const [state, setState] = useState({ key: null, quote: null, error: null, busy: false });
  const key = JSON.stringify([departure.id, customerId, code, travelers.map((t) => t.dateOfBirth ?? ''), rooms, extraIds]);
  useEffect(() => {
    if (!code) {
      setState({ key, quote: null, error: null, busy: false });
      return undefined;
    }
    let live = true;
    setState((s) => ({ ...s, busy: true }));
    const timer = setTimeout(() => {
      const body = {
        departureId: departure.id,
        travelers: travelers.map((t) => ({ fullName: t.fullName ?? '', dateOfBirth: t.dateOfBirth ?? '' })),
        rooms,
        extras: extraIds,
        promoCode: code,
        ...(customerId && { customerId }),
      };
      api('/bookings/quote', { method: 'POST', body })
        .then((r) => live && setState({ key, quote: r.quote, error: null, busy: false }))
        .catch((err) => live && setState({ key, quote: null, error: err.details?.promoCode?.[0] ?? err.message, busy: false }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const current = state.key === key;
  return { quote: current ? state.quote : null, error: current ? state.error : null, busy: Boolean(code) && (state.busy || !current) };
}

// "Have a code?": typed here (at most 30 characters, like the schema), applied with the button (or Enter), removed with
// "Remove". Typing another code over an applied one brings "Apply" back; the message under the field is about the
// applied code only (UI-06).
function PromoCodeField({ form, quote }) {
  const applied = form.watch('promoCode') ?? '';
  const [text, setText] = useState(applied);
  const typed = text.trim().toUpperCase();
  const retyped = Boolean(applied) && typed !== '' && typed !== applied;
  const apply = () => {
    form.setValue('promoCode', typed);
    form.clearErrors('promoCode');
  };
  const error = quote.error ?? fieldError(form, 'promoCode');
  const used = quote.quote?.promo;
  const help = retyped
    ? tx('Press Apply to use the new code.')
    : quote.busy
      ? tx('Checking the code…')
      : used
        ? tx('{{code}} saves you {{discount}}.', { code: used.code, discount: formatPrice(used.discount) })
        : (quote.quote?.promoNotice ?? tx('One discount per booking. A code does not apply to extras.'));
  return (
    <div className="flex items-start gap-2 border-t border-primary-900/10 pt-4">
      <Input
        label={tx('Have a code?')}
        className="min-w-0 flex-1"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            apply();
          }
        }}
        autoComplete="off"
        autoCapitalize="characters"
        maxLength={30}
        error={applied && !retyped ? error : undefined}
        hint={help}
      />
      <div className="pt-6">
        {applied && !retyped ? (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            onClick={() => {
              setText('');
              form.setValue('promoCode', '');
            }}
          >
            {tx('Remove')}
          </Button>
        ) : (
          <Button type="button" size="sm" variant="secondary" onClick={apply} disabled={!text.trim()}>
            {tx('Apply')}
          </Button>
        )}
      </div>
    </div>
  );
}

// ENH-04 (KAN-109): optional extras (travel insurance, airport transfer, visa help), priced per traveler or per
// booking. The price is frozen when the places are held.
function ExtrasStep({ form, extras, travelerCount }) {
  const chosen = form.watch('extras') ?? [];
  if (!extras.length) return null;
  const toggle = (id) => {
    form.setValue('extras', chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
    form.clearErrors('extras');
  };
  const error = fieldError(form, 'extras');
  return (
    <fieldset className="space-y-3 border border-primary-900/10 bg-surface p-5">
      <legend className="px-2 font-display text-xl text-primary-900">{tx('Extras')}</legend>
      <p className="text-sm text-primary-600">{tx('Optional. Add them now and they are on your invoice.')}</p>
      <ul className="space-y-2">
        {extras.map((e) => {
          const count = e.per === 'PERSON' ? travelerCount : 1;
          return (
            <li key={e.id}>
              <Checkbox
                checked={chosen.includes(e.id)}
                onChange={() => toggle(e.id)}
                label={
                  <>
                    <span className="font-medium text-primary-900">{e.name}</span>{' '}
                    <span className="text-primary-600">
                      {formatPrice(e.price)} {e.per === 'PERSON' ? tx('per traveler ({{value}} for {{count}})', { value: formatPrice(Number(e.price) * count), count }) : tx('per booking')}
                      {!e.refundable && tx(' · not refunded if you cancel')}
                    </span>
                  </>
                }
              />
            </li>
          );
        })}
      </ul>
      {error && <p role="alert" className="text-sm font-medium text-danger-700">{error}</p>}
    </fieldset>
  );
}

export default function Book() {
  const { departureId } = useParams();
  const [params] = useSearchParams();
  const location = useLocation();
  const { user, loading: authLoading } = useAuth();
  const [state, setState] = useState({ loading: true, error: null, departure: null });

  useEffect(() => {
    api(`/departures/${departureId}`)
      .then((r) => setState({ loading: false, error: null, departure: r.departure }))
      .catch((err) => setState({ loading: false, error: err.message, departure: null }));
  }, [departureId]);

  if (authLoading) return <div className="flex justify-center py-16"><Spinner label={tx('Checking your account')} /></div>;
  if (!user) {
    const next = encodeURIComponent(location.pathname + location.search);
    return <Navigate to={`/login?reason=book&next=${next}`} replace />;
  }
  if (user.role !== 'CUSTOMER') {
    return (
      <Alert tone="info" title={tx('Online booking is for customer accounts')}>
        {tx('Staff book for customers from the staff area (New booking). Log out and use a customer account to try the online flow.')}
      </Alert>
    );
  }
  if (state.loading) return <div className="flex justify-center py-16"><Spinner label={tx('Loading the departure')} /></div>;
  if (state.error) {
    return (
      <Alert tone="danger" title={tx('This date can\'t be booked')} action={<Button size="sm" variant="secondary" to="/search">{tx('Search trips')}</Button>}>
        {state.error}
      </Alert>
    );
  }

  const d = state.departure;
  return (
    <div className="space-y-8">
      <header>
        <p className="eyebrow text-accent-700">{d.package.destination.name}, {d.package.destination.country}</p>
        <h1 className="mt-2 text-4xl">{tx('Book {{title}}', { title: d.package.title })}</h1>
        <p className="mt-2 text-primary-600">{formatRange(d.departureDate, d.returnDate)}</p>
      </header>
      <BookingSteps current={0} />
      {d.placesLeft === 0 ? (
        <Alert tone="warning" title={tx('This date is full')} action={<Button size="sm" variant="secondary" to={`/packages/${d.package.id}`}>{tx('Other dates')}</Button>}>
          {tx('Choose another date for this trip.')}
        </Alert>
      ) : (
        <BookingForm departure={d} initialCount={Number(params.get('travelers')) || 1} />
      )}
    </div>
  );
}
