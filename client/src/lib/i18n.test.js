import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { resources } from './translations.js';

const sourceRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(absolute) : /\.(jsx|js)$/.test(entry.name) ? [absolute] : [];
  });
}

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

test('every literal translation call in the client has a dictionary entry', () => {
  const english = new Set(flattenKeys(resources.en.translation));
  const missing = [];
  const call = /\b(?:t|i18n\.t)\s*\(\s*['"`]([^'"`]+)['"`]/g;

  for (const file of sourceFiles(sourceRoot)) {
    if (file.endsWith('translations.js') || file.endsWith('i18n.test.js')) continue;
    const source = readFileSync(file, 'utf8');
    for (const match of source.matchAll(call)) {
      if (match[1].includes('${')) continue; // Dynamic status/choice families have separately enumerated dictionaries.
      if (!english.has(match[1])) missing.push(`${path.relative(sourceRoot, file)}: ${match[1]}`);
    }
  }
  assert.deepEqual(missing, []);
});
