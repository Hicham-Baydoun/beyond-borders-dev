import { mark, tx } from '../../lib/text.js';
// NFR-USA-01 (KAN-76): where the customer is in the booking, on every booking page: Travelers, Review, Pay.
// current: 0 = Travelers, 1 = Review, 2 = Pay. Earlier steps show a tick.
const STEPS = [mark('Travelers'), mark('Review'), mark('Pay')];

export default function BookingSteps({ current }) {
  return (
    <ol aria-label={tx('Booking steps')} className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {STEPS.map((step, i) => {
        const done = i < current;
        const here = i === current;
        return (
          <li key={step} aria-current={here ? 'step' : undefined} className="flex items-center gap-2">
            <span
              aria-hidden="true"
              className={`flex h-7 w-7 items-center justify-center rounded-full border font-semibold ${
                here ? 'border-primary-900 bg-primary-900 text-paper' : done ? 'border-accent-600 text-accent-700' : 'border-primary-900/20 text-primary-500'
              }`}
            >
              {done ? '✓' : i + 1}
            </span>
            <span className={here ? 'font-semibold text-primary-900' : 'text-primary-600'}>
              {tx(step)}
              {done && <span className="sr-only"> {tx('(done)')}</span>}
            </span>
            {i < STEPS.length - 1 && <span aria-hidden="true" className="ms-1 h-px w-6 bg-primary-900/20 sm:w-10" />}
          </li>
        );
      })}
    </ol>
  );
}
