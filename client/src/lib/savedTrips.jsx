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
  // Bumped by every load and every save or unsave, so a slow older load never undoes a newer click.
  const version = useRef(0);

  const refresh = useCallback(() => {
    const mine = (version.current += 1);
    if (!customerId) {
      setIds(new Set());
      return Promise.resolve();
    }
    return api('/saved-trips/ids')
      .then((r) => mine === version.current && setIds(new Set(r.packageIds)))
      .catch(() => {}); // the hearts just show as not saved; saving still works
  }, [customerId]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  // Saves or unsaves one package. Returns true when it is now saved. Throws the API error (shown by the caller).
  const toggle = useCallback(async (packageId, saved) => {
    version.current += 1;
    await api(`/saved-trips/${packageId}`, { method: saved ? 'DELETE' : 'PUT' });
    setIds((prev) => {
      const next = new Set(prev);
      if (saved) next.delete(packageId);
      else next.add(packageId);
      return next;
    });
    return !saved;
  }, []);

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
