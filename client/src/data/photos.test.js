import assert from 'node:assert/strict';
import test from 'node:test';
import { destinationPhoto } from './photos.js';

test('returns the matching static photo for each seeded destination', () => {
  assert.equal(destinationPhoto('Dubai')?.src, '/images/destinations/dubai.jpg');
  assert.equal(destinationPhoto('Istanbul')?.src, '/images/destinations/istanbul.jpg');
  assert.equal(destinationPhoto('Antalya')?.src, '/images/destinations/antalya.jpg');
  assert.equal(destinationPhoto('Paris')?.src, '/images/destinations/paris.jpg');
});

test('ignores case and surrounding spaces, and returns null for unknown or non-city keys', () => {
  assert.equal(destinationPhoto('  istanbul  ')?.src, '/images/destinations/istanbul.jpg');
  assert.equal(destinationPhoto('parisSunrise'), null);
  assert.equal(destinationPhoto('Unknown City'), null);
  assert.equal(destinationPhoto('toString'), null);
  assert.equal(destinationPhoto(null), null);
});
