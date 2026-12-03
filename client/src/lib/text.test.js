// KAN-116: every text shown with tx() or kept with mark() has its Arabic, with the same variables, and no entry is unused.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { arabicText } from './arabicText.js';
import { tx } from './text.js';

const src = join(dirname(fileURLToPath(import.meta.url)), '..');
const files = readdirSync(src, { recursive: true })
  .map(String)
  .filter((f) => /\.jsx?$/.test(f) && !/\.test\.js$/.test(f) && !/(^|[\\/])(text|arabicText|arabicStaffText|arabicMessages)\.js$/.test(f));

// The first argument of tx( and mark( when it is written there ('...'); a variable is checked through its mark().
const CALL = /\b(?:tx|mark)\(\s*'((?:[^'\\]|\\.)*)'/g;
const found = new Map();
for (const file of files) {
  for (const [, raw] of readFileSync(join(src, file), 'utf8').matchAll(CALL)) {
    const text = raw.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c));
    if (!found.has(text)) found.set(text, file);
  }
}
const vars = (text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((m) => m[1]).sort();

test('every text on a page has its Arabic', () => {
  assert.ok(found.size > 300, `only ${found.size} texts found: has the helper been renamed?`);
  const missing = [...found].filter(([text]) => !arabicText[text]?.trim()).map(([text, file]) => `${file}: ${text}`);
  assert.deepEqual(missing, []);
});

test('an Arabic text uses exactly the variables of the English one', () => {
  const wrong = Object.entries(arabicText).filter(([en, ar]) => vars(en).join() !== vars(ar).join());
  assert.deepEqual(wrong, []);
});

test('no Arabic entry is left without a text', () => {
  assert.deepEqual(Object.keys(arabicText).filter((text) => !found.has(text)), []);
});

test('tx: English as written, Arabic when the page is Arabic, empty for a missing value', () => {
  assert.equal(tx('Book {{title}}', { title: 'Dubai' }), 'Book Dubai');
  assert.equal(tx('{{value}} It is', { value: false }), ' It is');
  const before = globalThis.document;
  globalThis.document = { documentElement: { lang: 'ar' } };
  try {
    assert.equal(tx('Book {{title}}', { title: 'دبي' }), 'احجز دبي');
    assert.equal(tx('A text nobody translated'), 'A text nobody translated');
  } finally {
    globalThis.document = before;
  }
});

test('server messages are translated too, with their values in place', () => {
  const before = globalThis.document;
  globalThis.document = { documentElement: { lang: 'ar' } };
  try {
    assert.equal(tx('Settings saved.'), 'حُفظت الإعدادات.');
    assert.equal(tx('The passport of Rana Khoury expires before the return date (2027-06-16).'), 'ينتهي جواز سفر Rana Khoury قبل تاريخ العودة (2027-06-16).');
    assert.equal(tx('Rana Khoury'), 'Rana Khoury');
  } finally {
    globalThis.document = before;
  }
  assert.equal(tx('Settings saved.'), 'Settings saved.');
});
