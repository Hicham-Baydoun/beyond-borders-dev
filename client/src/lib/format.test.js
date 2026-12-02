import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dateLocale, formatDay, formatRange, formatWeekday, nightsBetween } from './format.js';

test('API dates show the same day in every time zone', () => {
  assert.equal(formatDay('2027-06-12'), '12 Jun 2027');
  assert.equal(formatWeekday('2027-06-12'), 'Sat, 12 Jun 2027');
});

test('ranges drop the first year when both dates share it', () => {
  assert.equal(formatRange('2027-06-12', '2027-06-16'), '12 Jun to 16 Jun 2027');
  assert.equal(formatRange('2027-12-28', '2028-01-03'), '28 Dec 2027 to 3 Jan 2028');
});

test('Arabic ranges use Arabic month names and a localized join word', () => {
  const range = formatRange('2027-06-12', '2027-06-16', 'ar');
  assert.match(range, /يونيو/);
  assert.match(range, /إلى/);
  assert.notEqual(range, formatRange('2027-06-12', '2027-06-16', 'en-GB'));
});

test('in the browser the page language picks the format: English pages keep British dates', () => {
  globalThis.document = { documentElement: { lang: 'en' } };
  try {
    assert.equal(formatDay('2027-06-12'), '12 Jun 2027');
    assert.equal(formatRange('2027-06-12', '2027-06-16'), '12 Jun to 16 Jun 2027');
    document.documentElement.lang = 'ar';
    assert.match(formatDay('2027-06-12'), /يونيو/);
  } finally {
    delete globalThis.document;
  }
  assert.equal(dateLocale('en'), 'en-GB');
  assert.equal(dateLocale('ar'), 'ar');
});

test('nights between two dates', () => {
  assert.equal(nightsBetween('2027-06-12', '2027-06-16'), 4);
});

