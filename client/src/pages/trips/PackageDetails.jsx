// /packages/:id: everything about a trip before booking it (FR-SRC-03).
// "Book now" goes to /book/:departureId; the booking page sends visitors to log in first.
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatRange, nightsBetween } from '../../lib/format.js';
import { agePriceNote } from '../../lib/agePrices.js';
import { Alert, Badge, Button, Spinner, Table, formatPrice } from '../../components/ui';
import { PackageReviews } from '../booking/Review.jsx';
import { JoinWaitlistButton } from '../booking/Waitlist.jsx';
import SaveTripButton from '../../components/SaveTripButton.jsx';
import { tx } from '../../lib/text.js';

function Gallery({ photos, title }) {
  const [current, setCurrent] = useState(0);
  if (!photos.length) {
    return <div className="flex aspect-[16/9] items-center justify-center bg-primary-100 text-6xl text-primary-300" aria-hidden="true">✈</div>;
  }
  return (
    <div className="space-y-3">
      <img src={photos[current].url} alt={tx('{{title}}, photo {{value}} of {{length}}', { title, value: current + 1, length: photos.length })} className="aspect-[16/9] w-full object-cover" />
      {photos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setCurrent(i)}
              aria-label={tx('Show photo {{value}}', { value: i + 1 })}
              aria-current={i === current}
              className={`h-16 w-24 shrink-0 overflow-hidden ring-2 ring-offset-2 ${i === current ? 'ring-accent-600' : 'ring-transparent'}`}
            >
              <img src={p.url} alt="" className="h-full w-full object-cover" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

const PriceTag = ({ price, size = 'text-2xl' }) => (
  <span>
    {price.oldPrice && <span className="me-2 text-sm text-primary-500 line-through">{formatPrice(price.oldPrice)}</span>}
    <span className={`font-sans font-semibold tabular-nums text-primary-900 ${size}`}>{formatPrice(price.pricePerPerson)}</span>
  </span>
);

export default function PackageDetails() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const travelers = params.get('travelers') ?? '1';
  const highlight = Number(params.get('departure'));
  const [state, setState] = useState({ loading: true, error: null, pkg: null });

  useEffect(() => {
    api(`/packages/${id}`)
      .then((r) => setState({ loading: false, error: null, pkg: r.package }))
      .catch((err) => setState({ loading: false, error: err.message, pkg: null }));
  }, [id]);

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label={tx('Loading the trip')} /></div>;
  if (state.error) {
    return (
      <Alert tone="danger" title={tx('This trip is not available')} action={<Button size="sm" variant="secondary" to="/search">{tx('Search trips')}</Button>}>
        {state.error}
      </Alert>
    );
  }

  const p = state.pkg;
  const ageNote = agePriceNote(p.fromPrice, formatPrice); // ENH-02
  const services = p.includedServices.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  const columns = [
    {
      key: 'dates',
      header: tx('Dates'),
      render: (d) => (
        <span className="block">
          <span className="block font-medium text-primary-900">{formatRange(d.departureDate, d.returnDate)}</span>
          <span className="block text-xs text-primary-500">{tx('{{departureDate}} nights', { departureDate: nightsBetween(d.departureDate, d.returnDate) })}</span>
        </span>
      ),
    },
    { key: 'price', header: tx('Per person'), align: 'right', render: (d) => <PriceTag price={d} size="text-lg" /> },
    {
      key: 'placesLeft',
      header: tx('Places left'),
      align: 'right',
      render: (d) => (d.placesLeft === 0 ? <Badge tone="neutral">{tx('Full')}</Badge> : <Badge tone={d.placesLeft <= 5 ? 'warning' : 'neutral'}>{d.placesLeft}</Badge>),
    },
    {
      key: 'book',
      header: <span className="sr-only">{tx('Book')}</span>,
      align: 'right',
      render: (d) =>
        d.placesLeft > 0 ? (
          <Button size="sm" variant={d.id === highlight ? 'accent' : 'primary'} to={`/book/${d.id}?travelers=${travelers}`}>
            {tx('Book now')}
          </Button>
        ) : (
          <JoinWaitlistButton departure={d} travelers={travelers} /> // ENH-01
        ),
    },
  ];

  return (
    <article className="space-y-10">
      <header>
        <p className="eyebrow text-accent-700">{p.destination.name}, {p.destination.country}</p>
        <div className="mt-2 flex items-start justify-between gap-4">
          <h1 className="min-w-0 break-words text-4xl sm:text-5xl">{p.title}</h1>
          <SaveTripButton packageId={p.id} title={p.title} className="mt-1" /> {/* ENH-08 */}
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-primary-600">
          <span>{tx('{{durationDays}} days', { durationDays: p.durationDays })}</span>
          <span aria-hidden="true">·</span>
          <span>{tx('From')} <PriceTag price={p.fromPrice} size="text-lg" /> {tx('per person')}</span>
          <span aria-hidden="true">·</span>
          <span>{p.reviewCount ? tx('{{averageRating}} ★ from {{reviewCount}} {{value}}', { averageRating: p.averageRating, reviewCount: p.reviewCount, value: p.reviewCount === 1 ? tx('review') : tx('reviews') }) : tx('No reviews yet')}</span>
        </p>
        {ageNote && <p className="mt-1 text-sm text-primary-600">{ageNote}</p>}
        {/* ENH-03: prices are per person sharing a room. */}
        <p className="mt-1 text-sm text-primary-600">
          {tx('Per person sharing a double or twin room. {{value}}', { value: p.singleSupplement != null ? tx('Single room: {{singleSupplement}} more.', { singleSupplement: formatPrice(p.singleSupplement) }) : tx('Single rooms are not offered on this trip.') })}
        </p>
      </header>

      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <Gallery photos={p.photos} title={p.title} />
        <div className="space-y-6">
          <section>
            <h2 className="text-2xl">{tx('About this trip')}</h2>
            <p className="mt-2 whitespace-pre-line text-primary-700">{p.description}</p>
          </section>
          <section>
            <h2 className="text-2xl">{tx('Included')}</h2>
            <ul className="mt-2 space-y-1 text-primary-700">
              {services.map((s) => (
                <li key={s} className="flex gap-2"><span aria-hidden="true" className="text-accent-700">✓</span>{s}</li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {p.extras?.length > 0 && (
        <section aria-labelledby="extras-title">
          <h2 id="extras-title" className="text-2xl">{tx('Optional extras')}</h2>
          <ul className="mt-2 space-y-1 text-primary-700">
            {p.extras.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-2">
                <span>{e.name}</span>
                <span className="text-primary-500">
                  {formatPrice(e.price)} {e.per === 'PERSON' ? tx('per traveler') : tx('per booking')}
                  {!e.refundable && tx(', not refunded on cancellation')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="dates-title">
        <h2 id="dates-title" className="text-3xl">{tx('Dates and prices')}</h2>
        <div className="mt-4">
          <Table columns={columns} rows={p.departures} caption={tx('Upcoming departures')} empty={tx('No upcoming departures for this trip right now. Check back soon.')} />
        </div>
      </section>

      <PackageReviews packageId={p.id} />
    </article>
  );
}
