import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pollDelay } from './poll.js';

test('every second for the first 10 seconds', () => {
  for (const ms of [0, 1500, 9999]) assert.equal(pollDelay(ms), 1000);
});

test('then slower, never more than 5 seconds apart', () => {
  assert.equal(pollDelay(10_000), 2000);
  assert.equal(pollDelay(25_000), 3000);
  assert.equal(pollDelay(39_999), 4000);
  assert.equal(pollDelay(40_000), 5000);
  assert.equal(pollDelay(600_000), 5000);
});
