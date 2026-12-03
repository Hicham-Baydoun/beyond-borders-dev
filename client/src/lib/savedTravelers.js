// ENH-07 (KAN-112): the booking form's "Choose saved travelers". Kept free of React so `npm test -w client` checks it.

export const blankTraveler = { fullName: '', dateOfBirth: '', passportNo: '', passportExpiry: '' };

// Nothing typed and not a saved traveler: a place the next saved traveler can take.
const isEmpty = (t) => !t || (!t.savedTravelerId && !t.fullName?.trim() && !t.dateOfBirth && !t.passportNo?.trim() && !t.passportExpiry);

// A saved traveler as the form holds it: the details to check, and no passport number. The server uses the saved
// number unless one is typed (a customer only ever sees its last 3 characters).
export const fromSaved = (s) => ({ fullName: s.fullName, dateOfBirth: s.dateOfBirth, passportNo: '', passportExpiry: s.passportExpiry, savedTravelerId: s.id });

// Adds saved travelers: each takes the first empty traveler, then new travelers are added up to `max`. Travelers
// already in the form are skipped. Returns the new list (the form's travelers and their number).
export function addSaved(travelers, saved, max) {
  const next = [...travelers];
  for (const s of saved) {
    if (next.some((t) => t?.savedTravelerId === s.id)) continue;
    const empty = next.findIndex(isEmpty);
    if (empty >= 0) next[empty] = fromSaved(s);
    else if (next.length < max) next.push(fromSaved(s));
  }
  return next;
}

// Takes a saved traveler out: its place is emptied, so the number of travelers (and the rooms) stay.
export const removeSaved = (travelers, id) => travelers.map((t) => (t?.savedTravelerId === id ? { ...blankTraveler } : t));

// True when one more saved traveler fits: an empty place, or fewer travelers than `max`.
export const roomForMore = (travelers, max) => travelers.length < max || travelers.some(isEmpty);

// 'YYYY-MM-DD' strings compare as dates. "Expires soon": within 6 months, as the reminder email (M12) says.
export function passportState(expiry, today) {
  if (expiry < today) return 'expired';
  const [y, m, d] = today.split('-').map(Number);
  const limit = new Date(Date.UTC(y, m - 1 + 6, 1));
  limit.setUTCDate(Math.min(d, new Date(Date.UTC(limit.getUTCFullYear(), limit.getUTCMonth() + 1, 0)).getUTCDate()));
  return expiry <= limit.toISOString().slice(0, 10) ? 'soon' : 'valid';
}
