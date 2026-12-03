// FR-REV-01 (KAN-60): a customer rates a Completed trip once (1-5 stars, optional comment), and the trip page lists
// the visible reviews. The same shared Zod schema checks the form here and on the server.
import { useTranslation } from 'react-i18next';
import { dateLocale } from '../../lib/format.js';
import { formatNumber } from '../../lib/price.js';
import { useEffect, useState } from 'react';
import { REVIEW_MAX, reviewCreateSchema } from '@bb/shared';
import { api } from '../../lib/api.js';
import { useApiForm } from '../../lib/useApiForm.js';
import { fieldError, FormError } from '../../components/ui/FormField.jsx';
import { Button, Spinner, Textarea, useToast } from '../../components/ui';
import { mark, tx } from '../../lib/text.js';

const LABELS = ['', mark('Poor'), mark('Fair'), mark('Good'), mark('Very good'), mark('Excellent')];

// ENH-10 (KAN-115): the agency's reply, under the review it answers.
export function AgencyReply({ reply }) {
  const { t } = useTranslation();
  if (!reply) return null;
  return (
    <div className="mt-3 border-s-2 border-accent-600/60 ps-4">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent-700">{t('packageDetails.reply')}</p>
      <p dir="auto" className="mt-1 whitespace-pre-line text-sm text-primary-700 [overflow-wrap:anywhere]">{reply}</p>
    </div>
  );
}

export function Stars({ rating, size = 'text-lg' }) {
  const { t } = useTranslation();
  return (
    <span className={`${size} tracking-wider text-accent-700`} role="img" aria-label={t('packageDetails.stars', { rating: formatNumber(rating) })}>
      {'★'.repeat(rating)}<span className="text-primary-900/20">{'★'.repeat(5 - rating)}</span>
    </span>
  );
}

// Five radio buttons drawn as stars: arrow keys move between them, the label says what each means.
function StarPicker({ form }) {
  const value = Number(form.watch('rating')) || 0;
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  const error = fieldError(form, 'rating');
  return (
    <fieldset>
      <legend className="text-sm font-medium">{tx('Your rating')} <span aria-hidden="true">*</span></legend>
      <div className="mt-1 flex items-center gap-3" onMouseLeave={() => setHover(0)}>
        <div className="flex">
          {[1, 2, 3, 4, 5].map((n) => (
            <label key={n} className="cursor-pointer p-0.5" onMouseEnter={() => setHover(n)}>
              <input type="radio" value={n} className="peer sr-only" {...form.register('rating')} aria-describedby={error ? 'rating-error' : undefined} />
              <span aria-hidden="true" className={`text-3xl leading-none peer-focus-visible:outline peer-focus-visible:outline-2 ${n <= shown ? 'text-accent-700' : 'text-primary-900/20'}`}>★</span>
              <span className="sr-only">{tx('{{n}} {{stars}}, {{label}}', { n, stars: n === 1 ? tx('star') : tx('stars'), label: tx(LABELS[n]) })}</span>
            </label>
          ))}
        </div>
        <span className="text-sm text-primary-600" aria-live="polite">{tx(LABELS[shown])}</span>
      </div>
      {error && <p id="rating-error" className="mt-1 text-sm text-danger-700">{error}</p>}
    </fieldset>
  );
}

// initialRating (ENH-09): the star clicked in the "How was your trip?" email.
function ReviewForm({ reference, onDone, initialRating = '' }) {
  const toast = useToast();
  const form = useApiForm(reviewCreateSchema, { reference, rating: initialRating, comment: '' });
  const length = (form.watch('comment') ?? '').length;
  const onSubmit = form.submit(async (values) => {
    const r = await api('/reviews', { method: 'POST', body: values });
    toast.success(r.message);
    onDone(r.review);
  });
  return (
    <form onSubmit={onSubmit} className="space-y-4 border border-primary-900/10 bg-surface p-5" noValidate>
      <FormError form={form} />
      <StarPicker form={form} />
      <Textarea
        label={tx('Comment (optional)')}
        rows={4}
        maxLength={REVIEW_MAX}
        hint={tx('{{value}} / {{value2}} characters', { value: length.toLocaleString('en-US'), value2: REVIEW_MAX.toLocaleString('en-US') })}
        error={fieldError(form, 'comment')}
        {...form.register('comment')}
      />
      <Button type="submit" loading={form.formState.isSubmitting}>{tx('Send review')}</Button>
    </form>
  );
}

// On the customer's booking page: their review, or the form once the trip is completed.
export function ReviewSection({ reference, initialRating }) {
  const [state, setState] = useState({ loading: true, review: null, canReview: false });
  useEffect(() => {
    api(`/bookings/${reference}/review`)
      .then((r) => setState({ loading: false, ...r }))
      .catch(() => setState({ loading: false, review: null, canReview: false }));
  }, [reference]);
  // ENH-09: the link in the review email ends in #review; the section only exists once loaded.
  useEffect(() => {
    if (!state.loading && window.location.hash === '#review') document.getElementById('review')?.scrollIntoView({ block: 'start' });
  }, [state.loading]);
  if (state.loading || (!state.review && !state.canReview)) return null;
  return (
    <section id="review" className="scroll-mt-24 space-y-3" aria-labelledby="review-title">
      <h2 id="review-title" className="text-2xl">{state.review ? tx('Your review') : tx('How was your trip?')}</h2>
      {state.review ? (
        <div className="border border-primary-900/10 bg-surface p-5">
          <Stars rating={state.review.rating} />
          {state.review.comment && <p dir="auto" className="mt-2 whitespace-pre-line text-primary-700">{state.review.comment}</p>}
          <AgencyReply reply={state.review.reply} />
        </div>
      ) : (
        <ReviewForm reference={reference} initialRating={initialRating} onDone={(review) => setState({ loading: false, review, canReview: false })} />
      )}
    </section>
  );
}

// On the trip page: visible reviews, newest first.
export function PackageReviews({ packageId }) {
  const { t, i18n } = useTranslation();
  const reviewDate = new Intl.DateTimeFormat(dateLocale(i18n.resolvedLanguage), { month: 'long', year: 'numeric' });
  const [state, setState] = useState({ loading: true, reviews: [] });
  useEffect(() => {
    api(`/packages/${packageId}/reviews`)
      .then((r) => setState({ loading: false, reviews: r.reviews }))
      .catch(() => setState({ loading: false, reviews: [] }));
  }, [packageId]);
  return (
    <section aria-labelledby="reviews-title" className="space-y-4">
      <h2 id="reviews-title" className="text-3xl">{t('packageDetails.reviews')}</h2>
      {state.loading ? (
        <Spinner label={t('packageDetails.loadingReviews')} />
      ) : state.reviews.length === 0 ? (
        <p className="text-primary-600">{t('packageDetails.emptyReviews')}</p>
      ) : (
        <ul className="divide-y divide-primary-900/10 border border-primary-900/10 bg-surface">
          {state.reviews.map((r) => (
            <li key={r.id} className="p-5">
              <div className="flex flex-wrap items-baseline gap-x-3">
                <Stars rating={r.rating} />
                <span className="font-medium"><bdi>{r.author}</bdi></span>
                <span className="text-sm text-primary-600">{reviewDate.format(new Date(r.createdAt))}</span>
              </div>
              {r.comment && <p dir="auto" className="mt-2 whitespace-pre-line text-primary-700">{r.comment}</p>}
              <AgencyReply reply={r.reply} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
