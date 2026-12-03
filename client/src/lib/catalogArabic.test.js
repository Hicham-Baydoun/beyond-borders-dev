import assert from 'node:assert/strict';
import test from 'node:test';
import { localizeCatalogText } from './catalogArabic.js';

test('known catalog copy is translated only in Arabic', () => {
  assert.equal(localizeCatalogText('Istanbul City Break', 'en'), 'Istanbul City Break');
  assert.equal(localizeCatalogText('Istanbul City Break', 'ar'), 'عطلة في إسطنبول');
  assert.equal(localizeCatalogText('airport transfers', 'ar'), 'التنقل من وإلى المطار');
});

test('edited or already Arabic catalog content keeps its original wording', () => {
  for (const original of ['Istanbul City Break with a ferry tour.', 'جولة بالقارب', 'constructor']) {
    assert.equal(localizeCatalogText(original, 'ar'), original);
  }
});
