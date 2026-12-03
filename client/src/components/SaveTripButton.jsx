// ENH-08 (KAN-113): the heart that saves a trip. Visitors go to log in first and come back to the same page; staff
// don't see it (saved trips are for customers). 44 px touch target (KAN-84).
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { useSavedTrips } from '../lib/savedTrips.jsx';
import { Button, cx, useToast } from './ui';
import { tx } from '../lib/text.js';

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
      if (now) toast.success(tx('Saved to your trips'), tx('Turn on alerts on Saved trips to hear about new dates and price drops.'));
      else toast.success(tx('Removed from your saved trips'));
    } catch (err) {
      toast.error(saved ? 'Not removed' : 'Not saved', err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      size="icon"
      variant={tone === 'overlay' ? 'overlay' : 'ghost'}
      onClick={onClick}
      disabled={busy}
      aria-pressed={saved}
      aria-label={saved ? tx('Remove {{title}} from saved trips', { title }) : tx('Save {{title}}', { title })}
      title={saved ? tx('Saved. Click to remove.') : tx('Save this trip')}
      className={cx(tone !== 'overlay' && 'ring-1 ring-inset ring-primary-900/20', className)}
    >
      {/* The color is on the icon, so it never competes with the button's own text color. */}
      <HeartIcon filled={saved} className={cx('h-5 w-5', saved && 'text-danger-600')} />
    </Button>
  );
}
