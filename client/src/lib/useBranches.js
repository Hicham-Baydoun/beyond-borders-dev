// The branches a super admin can filter by or book for (BRN-01). Branch staff get [] and need no filter:
// the server always limits them to their own branch (plus online bookings).
import { useEffect, useState } from 'react';
import { api } from './api.js';
import { useAuth } from './auth.jsx';
import { tx } from './text.js';

export function useBranches() {
  const { user } = useAuth();
  const isSuper = user?.role === 'SUPER_ADMIN';
  const [branches, setBranches] = useState([]);
  useEffect(() => {
    if (!isSuper) return;
    api('/branches')
      .then((r) => setBranches(r.branches))
      .catch(() => setBranches([]));
  }, [isSuper]);
  return { isSuper, branches };
}

// Options for a branch filter: every branch, one branch, or online bookings only.
export const branchFilterOptions = (branches) => [
  { value: '', label: tx('Every branch') },
  ...branches.map((b) => ({ value: String(b.id), label: b.name })),
  { value: 'online', label: tx('Online bookings') },
];
