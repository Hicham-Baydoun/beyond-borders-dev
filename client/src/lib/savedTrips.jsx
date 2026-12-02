// ENH-08 (KAN-113): which packages the logged-in customer saved, for the hearts (search results, package page) and
// the count in the menu. Visitors and staff have none. The server checks everything again.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';

const SavedTripsContext = createContext(null);

export function SavedTripsProvider({ children }) {
  const { user } = useAuth();
  const customerId = user?.role === 'CUSTOMER' ? user.id : null;
  const [ids, setIds] = useState(() => new Set());
  // Only the latest load fills the hearts. Clicks that finish while it loads are kept in `changes` and applied on top
  // of its answer, so a heart clicked during the first load is never undone.
  const version = useRef(0);
  const changes = useRef(new Map()); // packageId -> saved
  // The account the hearts belong to: a save that finishes after a logout (or another login) changes nothing.
  const owner = useRef(customerId);
  useEffect(() => {
    owner.current = customerId;
  }, [customerId]);

  const refresh = useCallback(() => {
    const mine = (version.current += 1);
    changes.current = new Map();
    if (!customerId) {
      setIds(new Set());
      return Promise.resolve();
    }
    return api('/saved-trips/ids')
      .then((r) => {
        if (mine !== version.current) return;
        const next = new Set(r.packageIds);
        for (const [packageId, saved] of changes.current) {
          if (saved) next.add(packageId);
          else next.delete(packageId);
        }
        setIds(next);
      })
      .catch(() => {}); // the hearts just show as not saved; saving still works
  }, [customerId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Saves or unsaves one package. Returns true when it is now saved. Throws the API error (shown by the caller).
  const toggle = useCallback(async (packageId, saved) => {
    const account = customerId;
    await api(`/saved-trips/${packageId}`, { method: saved ? 'DELETE' : 'PUT' });
    if (owner.current !== account) return !saved;
    changes.current.set(packageId, !saved);
    setIds((prev) => {
      const next = new Set(prev);
      if (saved) next.delete(packageId);
      else next.add(packageId);
      return next;
    });
    return !saved;
  }, [customerId]);

  const value = useMemo(
    () => ({ enabled: Boolean(customerId), count: ids.size, isSaved: (packageId) => ids.has(packageId), toggle, refresh }),
    [customerId, ids, toggle, refresh],
  );
  return <SavedTripsContext.Provider value={value}>{children}</SavedTripsContext.Provider>;
}

// Outside the provider (staff area, tests): nothing saved, nothing to count.
const NONE = { enabled: false, count: 0, isSaved: () => false, toggle: async () => false, refresh: async () => {} };
export function useSavedTrips() {
  return useContext(SavedTripsContext) ?? NONE;
}
