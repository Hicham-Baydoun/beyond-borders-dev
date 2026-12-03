// ENH-07 (KAN-112): "Choose saved travelers" on the booking form. Run with `npm test -w client`.
import test from 'node:test';
import assert from 'node:assert/strict';
import { addSaved, blankTraveler, passportState, removeSaved, roomForMore } from './savedTravelers.js';

const saved = [
  { id: 7, fullName: 'Rana Haddad', dateOfBirth: '1988-04-12', passportExpiry: '2031-05-20', passportNo: '**372' },
  { id: 8, fullName: 'Karim Haddad', dateOfBirth: '1986-09-30', passportExpiry: '2030-02-01', passportNo: '**415' },
  { id: 9, fullName: 'Lea Haddad', dateOfBirth: '2016-02-14', passportExpiry: '2029-11-11', passportNo: '**999' },
];

test('one click: 3 saved travelers fill a form that starts with 1 empty traveler, without a passport number', () => {
  const next = addSaved([{ ...blankTraveler }], saved, 9);
  assert.equal(next.length, 3);
  assert.deepEqual(next[0], { fullName: 'Rana Haddad', dateOfBirth: '1988-04-12', passportNo: '', passportExpiry: '2031-05-20', savedTravelerId: 7 });
  assert.deepEqual(next.map((t) => t.savedTravelerId), [7, 8, 9]);
});

test('a traveler already typed stays; saved ones take the empty places, then new ones up to the places left', () => {
  const typed = { fullName: 'Omar Typed', dateOfBirth: '1990-01-01', passportNo: 'OT1234567', passportExpiry: '2032-01-01' };
  const next = addSaved([typed, { ...blankTraveler }], saved, 3);
  assert.deepEqual(next.map((t) => t.fullName), ['Omar Typed', 'Rana Haddad', 'Karim Haddad']); // only 3 places
  assert.equal(roomForMore(next, 3), false);
});

test('choosing the same saved traveler twice adds it once; removing it empties its place', () => {
  const once = addSaved(addSaved([{ ...blankTraveler }], [saved[1]], 9), [saved[1]], 9);
  assert.deepEqual(once.map((t) => t.savedTravelerId), [8]);
  const removed = removeSaved(once, 8);
  assert.deepEqual(removed, [{ ...blankTraveler }]);
  assert.equal(roomForMore(removed, 1), true);
});

test('a saved passport is "soon" within 6 months, then "expired" after its date', () => {
  assert.equal(passportState('2027-06-02', '2026-12-02'), 'soon');
  assert.equal(passportState('2027-06-03', '2026-12-02'), 'valid');
  assert.equal(passportState('2026-12-01', '2026-12-02'), 'expired');
  assert.equal(passportState('2027-02-28', '2026-08-31'), 'soon');
});
