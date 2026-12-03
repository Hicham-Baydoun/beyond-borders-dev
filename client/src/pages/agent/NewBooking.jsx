// /agent/bookings/new: an agent books for a walk-in or phone customer (FR-BKG-07), in three steps on one page:
// choose the customer, choose the trip date, enter the travelers. Same checks as online (passports, places,
// price rule); the places are held for 24 hours until the payment is recorded (BR-02).
// ?customer=<id> arrives from the customer's record with the customer already chosen.
import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { useBranches } from '../../lib/useBranches.js';
import { formatRange } from '../../lib/format.js';
import { Alert, Button, Input, Select, Spinner, formatPrice, useToast } from '../../components/ui';
import { BookingForm } from '../booking/Book.jsx';
import { TagBadges } from './StaffNotes.jsx';
import { CustomerDialog, useCustomerSearch } from './Customers.jsx';
import { tx } from '../../lib/text.js';

function Step({ number, title, done, children, onChange }) {
  return (
    <section className="space-y-4 border border-primary-900/10 bg-surface p-6" aria-labelledby={`step-${number}`}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`step-${number}`} className="text-2xl">
          <span className="me-2 text-accent-700">{number}.</span>
          {title}
        </h2>
        {done && onChange && <Button size="sm" variant="ghost" onClick={onChange}>{tx('Change')}</Button>}
      </div>
      {children}
    </section>
  );
}

function ChooseCustomer({ onChoose }) {
  const [term, setTerm] = useState('');
  const [adding, setAdding] = useState(false);
  const { loading, customers } = useCustomerSearch(term);
  return (
    <div className="space-y-3">
      <Input label={tx('Find the customer')} type="search" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} placeholder={tx('Name, email or phone')} />
      {loading ? (
        <Spinner label={tx('Searching')} />
      ) : (
        <ul className="divide-y divide-primary-900/10 border border-primary-900/10">
          {customers.slice(0, 8).map((c) => (
            <li key={c.id}>
              <button type="button" onClick={() => onChoose(c)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-4 py-2 text-start hover:bg-primary-900/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-900/30">
                <span className="font-medium">{c.fullName} <TagBadges tags={c.tags} /></span>
                <span className="text-sm text-primary-600">{c.phone} · {c.email}</span>
              </button>
            </li>
          ))}
          {customers.length === 0 && <li className="px-4 py-3 text-sm text-primary-600">{tx('No customer found.')}</li>}
        </ul>
      )}
      <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>{tx('New customer')}</Button>
      {adding && <CustomerDialog prefill={{ fullName: term }} onClose={() => setAdding(false)} onSaved={(r) => onChoose(r.customer)} />}
    </div>
  );
}

function ChooseDeparture({ onChoose }) {
  const [term, setTerm] = useState('');
  const [state, setState] = useState({ loading: true, error: null, results: [] });
  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      api(`/search?${new URLSearchParams(term.trim() ? { destination: term.trim() } : {})}`)
        .then((r) => live && setState({ loading: false, error: null, results: r.results }))
        .catch((err) => live && setState({ loading: false, error: err.message, results: [] }));
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [term]);
  return (
    <div className="space-y-3">
      <Input label={tx('Destination')} type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder={tx('For example Istanbul')} />
      {state.error && <Alert tone="danger" title={state.error} />}
      {state.loading ? (
        <Spinner label={tx('Loading trips')} />
      ) : (
        <ul className="divide-y divide-primary-900/10 border border-primary-900/10">
          {state.results.slice(0, 12).map((r) => (
            <li key={r.departureId}>
              <button type="button" onClick={() => onChoose(r.departureId)} className="flex min-h-11 w-full flex-wrap items-center justify-between gap-2 px-4 py-2 text-start hover:bg-primary-900/5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-900/30">
                <span>
                  <span className="font-medium">{r.title}</span>
                  <span className="block text-sm text-primary-600">{tx('{{departureDate}} · {{placesLeft}} {{value}} left', { departureDate: formatRange(r.departureDate, r.returnDate), placesLeft: r.placesLeft, value: r.placesLeft === 1 ? tx('place') : tx('places') })}</span>
                </span>
                <span className="font-sans font-semibold tabular-nums">{formatPrice(r.pricePerPerson)}</span>
              </button>
            </li>
          ))}
          {state.results.length === 0 && <li className="px-4 py-3 text-sm text-primary-600">{tx('No trips match. Try another destination.')}</li>}
        </ul>
      )}
    </div>
  );
}

export default function NewBooking() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [customer, setCustomer] = useState(null);
  const [departure, setDeparture] = useState(null);
  const [problem, setProblem] = useState(null);
  // BRN-01: head office books for a branch; branch staff always book for their own.
  const { isSuper, branches } = useBranches();
  const [branchId, setBranchId] = useState('');

  // From a customer's record: start with that customer.
  const preset = params.get('customer');
  useEffect(() => {
    if (!preset) return;
    api(`/customers/${preset}`)
      .then((r) => setCustomer(r.customer))
      .catch((err) => setProblem(err.message));
  }, [preset]);

  const chooseDeparture = (id) =>
    api(`/departures/${id}`)
      .then((r) => setDeparture(r.departure))
      .catch((err) => setProblem(err.message));

  return (
    <div className="space-y-6">
      <header>
        <p className="eyebrow text-accent-700">{tx('Front desk')}</p>
        <h1 className="mt-2 text-4xl">{tx('New booking')}</h1>
      </header>
      {problem && <Alert tone="danger" title={problem} />}

      <Step number={1} title={customer ? customer.fullName : tx('Customer')} done={Boolean(customer)} onChange={() => setCustomer(null)}>
        {customer ? <p className="text-sm text-primary-600">{customer.phone} · {customer.email} <TagBadges tags={customer.tags} /></p> : <ChooseCustomer onChoose={setCustomer} />}
      </Step>

      {customer && (
        <Step number={2} title={departure ? departure.package.title : tx('Trip and date')} done={Boolean(departure)} onChange={() => setDeparture(null)}>
          {departure ? (
            <p className="text-sm text-primary-600">{tx('{{departureDate}} · {{pricePerPerson}} per person · {{placesLeft}} places left', { departureDate: formatRange(departure.departureDate, departure.returnDate), pricePerPerson: formatPrice(departure.pricePerPerson), placesLeft: departure.placesLeft })}</p>
          ) : (
            <ChooseDeparture onChoose={chooseDeparture} />
          )}
        </Step>
      )}

      {customer && departure && isSuper && (
        <Select
          label={tx('Branch this booking is for')}
          className="max-w-sm"
          required
          value={branchId}
          onChange={(e) => setBranchId(e.target.value)}
          options={[{ value: '', label: tx('Choose a branch') }, ...branches.filter((b) => b.active).map((b) => ({ value: String(b.id), label: b.name }))]}
        />
      )}

      {customer && departure && (!isSuper || branchId) && (
        <Step number={3} title={tx('Travelers')}>
          <BookingForm
            key={`${customer.id}-${departure.id}-${branchId}`}
            branchId={branchId ? Number(branchId) : undefined}
            departure={departure}
            initialCount={1}
            customerId={customer.id}
            holdNote={tx('The places are held for 24 hours. Record the payment on the next page to confirm the booking.')}
            onBooked={(r) => {
              toast.success(tx('Booking {{reference}} held', { reference: r.booking.reference }), r.message);
              navigate(`/agent/bookings/${r.booking.reference}`);
            }}
          />
        </Step>
      )}
    </div>
  );
}
