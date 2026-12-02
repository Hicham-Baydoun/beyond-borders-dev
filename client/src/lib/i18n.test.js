import test from 'node:test';
import assert from 'node:assert/strict';
import { resources } from './translations.js';

function flattenKeys(value, prefix = '') {
  return Object.entries(value).flatMap(([key, child]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    return child && typeof child === 'object' ? flattenKeys(child, path) : [path];
  }).sort();
}

test('English and Arabic dictionaries have the same complete key set', () => {
  const english = flattenKeys(resources.en.translation);
  const arabic = flattenKeys(resources.ar.translation);
  assert.deepEqual(arabic, english);
  for (const language of ['en', 'ar']) {
    for (const key of english) {
      const value = key.split('.').reduce((node, segment) => node[segment], resources[language].translation);
      assert.equal(typeof value, 'string', `${language}:${key} should be a string`);
      assert.ok(value.trim(), `${language}:${key} should not be empty`);
    }
  }
});

