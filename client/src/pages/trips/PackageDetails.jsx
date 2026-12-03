// /packages/:id: everything about a trip before booking it (FR-SRC-03).
// "Book now" goes to /book/:departureId; the booking page sends visitors to log in first.
import { Trans, useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { api } from '../../lib/api.js';
import { formatRange, nightsBetween } from '../../lib/format.js';
import { formatNumber } from '../../lib/price.js';
import { localizeCatalogText } from '../../lib/catalogArabic.js';
import { Alert, Badge, Button, Spinner, Table, formatPrice } from '../../components/ui';
import { PackageReviews } from '../booking/Review.jsx';
import { JoinWaitlistButton } from '../booking/Waitlist.jsx';
import SaveTripButton from '../../components/SaveTripButton.jsx';
import { destinationPhoto } from '../../data/photos.js';

function Gallery({ photos, title }) {
  const { t } = useTranslation();
  const [current, setCurrent] = useState(0);
  if (!photos.length) {
    return <div className="flex aspect-[16/9] items-center justify-center bg-primary-100 text-6xl text-primary-300" aria-hidden="true">✈</div>;
  }
  return (
    <div className="space-y-3">
      <img
        src={photos[current].url}
        alt={photos[current].alt ?? t('packageDetails.photo', {
          title, current: formatNumber(current + 1), total: formatNumber(photos.length),
        })}
        className="aspect-[16/9] w-full object-cover"
      />
      {photos.length > 1 && (
        <div className="flex gap-2 overflow-x-auto pb-1">
          {photos.map((p, i) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setCurrent(i)}
              aria-label={t('packageDetails.showPhoto', { number: formatNumber(i + 1) })}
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

const PriceTag = ({ price, money, size = 'text-2xl' }) => (
  <span>
    {price.oldPrice && <span className="me-2 text-sm text-primary-500 line-through">{money(price.oldPrice)}</span>}
    <span className={`font-sans font-semibold tabular-nums text-primary-900 ${size}`}>{money(price.pricePerPerson)}</span>
  </span>
);

export default function PackageDetails() {
  const { t, i18n } = useTranslation();
  const language = i18n.resolvedLanguage;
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

  if (state.loading) return <div className="flex justify-center py-16"><Spinner label={t('packageDetails.loading')} /></div>;
  if (state.error) {
    return (
      <Alert tone="danger" title={t('packageDetails.unavailable')} action={<Button size="sm" variant="secondary" to="/search">{t('packageDetails.search')}</Button>}>
        {t('packageDetails.loadError')}
      </Alert>
    );
  }

  const p = state.pkg;
  const catalog = (text) => localizeCatalogText(text, language);
  const title = catalog(p.title);
  const money = (amount) => formatPrice(amount, p.currency, language);
  const days = new Intl.NumberFormat(language === 'ar' ? 'ar-u-nu-arab' : 'en', {
    style: 'unit', unit: 'day', unitDisplay: 'long',
  });
  const { childPrice, infantPrice } = p.fromPrice;
  const services = (p.includedServices ?? '').split(/[,،\n]/).map((s) => s.trim()).filter(Boolean);
  const fallback = destinationPhoto(p.destination?.name);
  const galleryPhotos = p.photos.length ? p.photos : fallback ? [{
    id: 'default', url: fallback.src, alt: language === 'ar' ? undefined : fallback.alt,
  }] : [];
  const columns = [
    {
      key: 'dates',
      header: t('packageDetails.dates'),
      align: 'start',
      render: (d) => (
        <span className="block">
          <span className="block font-medium text-primary-900">{formatRange(d.departureDate, d.returnDate)}</span>
          <span className="block text-xs text-primary-500">{t('packageDetails.nights', { number: formatNumber(nightsBetween(d.departureDate, d.returnDate)) })}</span>
        </span>
      ),
    },
    { key: 'price', header: t('packageDetails.perPerson'), align: 'end', render: (d) => <PriceTag money={money} price={d} size="text-lg" /> },
    {
      key: 'placesLeft',
      header: t('packageDetails.places'),
      align: 'end',
      render: (d) => (d.placesLeft === 0 ? <Badge tone="neutral">{t('packageDetails.full')}</Badge> : <Badge tone={d.placesLeft <= 5 ? 'warning' : 'neutral'}>{formatNumber(d.placesLeft)}</Badge>),
    },
    {
      key: 'book',
      header: <span className="sr-only">{t('packageDetails.book')}</span>,
      align: 'end',
      render: (d) =>
        d.placesLeft > 0 ? (
          <Button size="sm" variant={d.id === highlight ? 'accent' : 'primary'} to={`/book/${d.id}?travelers=${travelers}`}>
            {t('waitlist.bookNow')}
          </Button>
        ) : (
          <JoinWaitlistButton departure={d} travelers={travelers} /> // ENH-01
        ),
    },
  ];

  return (
    <article className="space-y-10">
      <header>
        <p className="eyebrow text-accent-700"><bdi>{catalog(p.destination.name)}</bdi>{language === 'ar' ? '، ' : ', '}<bdi>{catalog(p.destination.country)}</bdi></p>
        <div className="mt-2 flex items-start justify-between gap-4">
          <h1 className="min-w-0 break-words text-4xl sm:text-5xl"><bdi>{title}</bdi></h1>
          <SaveTripButton packageId={p.id} title={p.title} className="mt-1" /> {/* ENH-08 */}
        </div>
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-primary-600">
          <span>{days.format(p.durationDays)}</span>
          <span aria-hidden="true">·</span>
          <span><Trans i18nKey="packageDetails.priceFrom" components={{ price: <PriceTag price={p.fromPrice} money={money} size="text-lg" /> }} /></span>
          <span aria-hidden="true">·</span>
          <span>{p.reviewCount ? t('packageDetails.reviewSummary', {
            rating: formatNumber(p.averageRating), number: formatNumber(p.reviewCount),
          }) : t('packageDetails.noReviews')}</span>
        </p>
        {childPrice != null && <p className="mt-1 text-sm text-primary-600">{t('packageDetails.children', { price: money(childPrice) })}</p>}
        {infantPrice != null && <p className="mt-1 text-sm text-primary-600">{t('packageDetails.infants', { price: money(infantPrice) })}</p>}
        {/* ENH-03: prices are per person sharing a room. */}
        <p className="mt-1 text-sm text-primary-600">
          {t('packageDetails.roomSharing')}{' '}
          {p.singleSupplement != null ? t('packageDetails.singleRoom', { price: money(p.singleSupplement) }) : t('packageDetails.noSingle')}
        </p>
      </header>

      <div className="grid gap-10 lg:grid-cols-[3fr_2fr]">
        <Gallery photos={galleryPhotos} title={title} key={p.id} />
        <div className="space-y-6">
          <section>
            <h2 className="text-2xl">{t('packageDetails.about')}</h2>
            <p dir="auto" className="mt-2 whitespace-pre-line text-primary-700">{catalog(p.description)}</p>
          </section>
          <section>
            <h2 className="text-2xl">{t('packageDetails.included')}</h2>
            <ul className="mt-2 space-y-1 text-primary-700">
              {services.map((s) => (
                <li key={s} className="flex gap-2"><span aria-hidden="true" className="text-accent-700">✓</span><bdi>{catalog(s)}</bdi></li>
              ))}
            </ul>
          </section>
        </div>
      </div>

      {p.extras?.length > 0 && (
        <section aria-labelledby="extras-title">
          <h2 id="extras-title" className="text-2xl">{t('packageDetails.extras')}</h2>
          <ul className="mt-2 space-y-1 text-primary-700">
            {p.extras.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-2">
                <bdi>{catalog(e.name)}</bdi>
                <span className="text-primary-500">
                  {e.per === 'PERSON'
                    ? t('packageDetails.extraPerson', { price: money(e.price) })
                    : t('packageDetails.extraBooking', { price: money(e.price) })}
                  {!e.refundable && <> · {t('packageDetails.nonRefundable')}</>}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section aria-labelledby="dates-title">
        <h2 id="dates-title" className="text-3xl">{t('packageDetails.datesPrices')}</h2>
        <div className="mt-4">
          <Table columns={columns} rows={p.departures} caption={t('packageDetails.upcoming')} empty={t('packageDetails.noDates')} />
        </div>
      </section>

      <PackageReviews packageId={p.id} />
    </article>
  );
}
