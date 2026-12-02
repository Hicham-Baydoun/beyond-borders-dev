import test from 'node:test';
import assert from 'node:assert/strict';
import { formatNumber, formatPrice } from './price.js';

test('price formatter uses the requested locale for Arabic numerals and currency layout', () => {
  const arabic = formatPrice(1234.5, 'USD', 'ar');
  assert.match(arabic, /[٠-٩]/);
  assert.match(formatNumber(1234, 'ar'), /[٠-٩]/);
  assert.notEqual(arabic, formatPrice(1234.5, 'USD', 'en-US'));
});

test('price formatter preserves the existing English output and invalid-value fallback', () => {
  assert.equal(formatPrice(650, 'USD', 'en-US'), '$650');
  assert.equal(formatPrice('not money', 'USD', 'en-US'), '-');
});

