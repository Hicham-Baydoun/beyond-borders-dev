import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SUGGESTIONS, suggestDestinations } from './destinationSuggestions.js';

const catalog = [
  { name: 'Istanbul', country: 'Turkey' },
  { name: 'Antalya', country: 'Turkey' },
  { name: 'Paris', country: 'France' },
  { name: 'Dubai', country: 'United Arab Emirates' },
  { name: 'Abu Dhabi', country: 'United Arab Emirates' },
  { name: 'Munich', country: 'Germany' },
];
const names = (text, list = catalog) => suggestDestinations(list, text).map((d) => d.name);

test('nothing is suggested before two letters', () => {
  assert.deepEqual(names(''), []);
  assert.deepEqual(names('d'), []);
  assert.deepEqual(names(' d '), []);
});

test('"du" suggests Dubai, whatever the case, with its country', () => {
  assert.deepEqual(suggestDestinations(catalog, 'du'), [{ name: 'Dubai', country: 'United Arab Emirates', typed: 2 }]);
  assert.deepEqual(names('DU'), ['Dubai']);
  assert.deepEqual(names('  Du '), ['Dubai']);
});

test('a word of the name or of the country can match; the name comes first', () => {
  assert.deepEqual(names('dh'), ['Abu Dhabi']);
  assert.deepEqual(names('tu'), ['Antalya', 'Istanbul']); // through Turkey
  assert.deepEqual(names('ar'), ['Abu Dhabi', 'Dubai']); // United Arab Emirates
  assert.deepEqual(names('pa'), ['Paris']);
  assert.deepEqual(names('an'), ['Antalya']); // the start of a word only: not Istanbul or France
});

test('typing past the start of the name keeps narrowing', () => {
  assert.deepEqual(names('abu d'), ['Abu Dhabi']);
  assert.deepEqual(names('dubaii'), []);
});

test('accents do not matter, and the highlight covers the typed letters', () => {
  const list = [{ name: 'Zürich', country: 'Switzerland' }];
  assert.deepEqual(suggestDestinations(list, 'zur'), [{ name: 'Zürich', country: 'Switzerland', typed: 3 }]);
  assert.deepEqual(names('mü'), ['Munich']);
  assert.equal(suggestDestinations(catalog, 'tu')[0].typed, 0); // matched through the country: nothing to light up
});

test('at most a handful of suggestions', () => {
  const many = Array.from({ length: 10 }, (_, i) => ({ name: `Sample ${i}`, country: 'Testland' }));
  assert.equal(names('sa', many).length, MAX_SUGGESTIONS);
});
