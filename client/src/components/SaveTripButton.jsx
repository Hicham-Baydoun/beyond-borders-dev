// ENH-08 (KAN-113): the heart that saves a trip. Visitors go to log in first and come back to the same page; staff
// don't see it (saved trips are for customers). 44 px touch target (KAN-84).
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { useSavedTrips } from '../lib/savedTrips.jsx';
import { cx, useToast } from './ui';

export function HeartIcon({ filled, className }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
      <path d="M12 20.5s-7.5-4.6-9.3-9.4C1.4 7.6 3.6 4.5 6.9 4.5c2 0 3.6 1.1 5.1 3 1.5-1.9 3.1-3 5.1-3 3.3 0 5.5 3.1 4.2 6.6-1.8 4.8-9.3 9.4-9.3 9.4z" />
    </svg>
  );
}

// tone: "overlay" on a photo (white disc), "plain" next to a heading.
export default function SaveTripButton({ packageId, title, tone = 'plain', className }) {
  const { user } = useAuth();
  const savedTrips = useSavedTrips();
  const navigate = useNavigate();
  const location = useLocation();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (user && user.role !== 'CUSTOMER') return null;

  const saved = savedTrips.isSaved(packageId);
  const onClick = async () => {
    if (!user) {
      navigate(`/login?reason=save&next=${encodeURIComponent(location.pathname + location.search)}`);
      return;
    }
    setBusy(true);
    try {
      const now = await savedTrips.toggle(packageId, saved);
      if (now) toast.success('Saved to your trips', 'Turn on alerts on Saved trips to hear about new dates and price drops.');
      else toast.success('Removed from your saved trips');
    } catch (err) {
      toast.error(saved ? 'Not removed' : 'Not saved', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      aria-pressed={saved}
      aria-label={saved ? `Remove ${title} from saved trips` : `Save ${title}`}
      title={saved ? 'Saved. Click to remove.' : 'Save this trip'}
      className={cx(
        'inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full transition-colors disabled:opacity-60',
        'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-900',
        tone === 'overlay' ? 'bg-paper/90 shadow-sm backdrop-blur hover:bg-paper' : 'ring-1 ring-inset ring-primary-900/20 hover:bg-primary-900/5',
        saved ? 'text-danger-600' : 'text-primary-900',
        className,
      )}
    >
      <HeartIcon filled={saved} className="h-5 w-5" />
    </button>
  );
}
