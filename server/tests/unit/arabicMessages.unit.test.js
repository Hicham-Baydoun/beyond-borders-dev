// KAN-116: every message the API or the shared schemas send to people has its Arabic in
// client/src/lib/arabicMessages.js (or in the client's other lists). A new message without one fails here.
const fs = require('fs');
const path = require('path');
const { parseSync, traverse } = require('@babel/core');

const ROOT = path.join(__dirname, '../../..');
const parse = (code, filename) => parseSync(code, { filename, sourceType: 'unambiguous', babelrc: false, configFile: false });

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (['__tests__', 'node_modules'].includes(e.name)) return [];
    const p = path.join(dir, e.name);
    return e.isDirectory() ? walk(p) : p.endsWith('.js') ? [p] : [];
  });
// Not messages on a page: emails and PDFs (they have their own Arabic), logs, checks and the sample booking of the
// invoice designer.
const SKIP_FILE = /(templates|templatesArabic|words|monthly|invoiceFields|export)\.js$|[\\/](checks|ops)[\\/]|sentry|fatalSentry|mailer|clock\.js$|paymentLink\.js$/;
const SKIP_TEXT = [
  'Invalid webhook signature.', // Stripe only
  'No payment recorded.', 'See the trip page.', 'Check out and return flight home.', // PDFs (words.js)
  'Departure to {place}, transfer to your hotel.', 'Your time in {place}, as described in the programme.',
  'Your travel documents (e-tickets, vouchers) are on your booking page once the agency adds them.',
];
const files = [...['modules', 'middleware', 'lib'].flatMap((d) => walk(path.join(ROOT, 'server/src', d))), ...walk(path.join(ROOT, 'shared'))].filter((f) => !SKIP_FILE.test(f));

const sentence = (s) => /^[A-Z{]/.test(s) && / /.test(s) && /[.?!]$/.test(s) && !/<p>|SELECT|\n/.test(s);
const isLog = (p) => Boolean(p.findParent((a) => a.isCallExpression() && /^(log|error|warn|info|debug)$/.test(a.node.callee.property?.name ?? '') && a.node.callee.object?.name === 'console'));

const found = new Map();
for (const file of files) {
  traverse(parse(fs.readFileSync(file, 'utf8'), file), {
    StringLiteral(p) {
      if (sentence(p.node.value) && !isLog(p)) found.set(p.node.value, path.basename(file));
    },
    TemplateLiteral(p) {
      const text = p.node.quasis.map((q) => q.value.cooked).join('{}');
      if (sentence(text) && / [a-z]+ ?/.test(text.replaceAll('{}', '')) && !isLog(p)) found.set(text, path.basename(file));
    },
  });
}

// The keys of the client's lists, read from their source (they are ES modules).
const keysOf = (name) => {
  const keys = new Map();
  traverse(parse(fs.readFileSync(path.join(ROOT, 'client/src/lib', name), 'utf8'), name), {
    ObjectProperty(p) {
      if (p.node.value.type === 'StringLiteral') keys.set(p.node.key.value ?? p.node.key.name, p.node.value.value);
    },
    ArrayExpression(p) {
      if (p.node.elements.length === 2 && p.node.elements.every((e) => e?.type === 'StringLiteral')) keys.set(p.node.elements[0].value, '');
    },
  });
  return keys;
};
const messages = keysOf('arabicMessages.js');
const elsewhere = new Set(['arabicText.js', 'arabicStaffText.js', 'formErrors.js'].flatMap((f) => [...keysOf(f).keys()]));

test('the scan finds the messages', () => {
  expect(found.size).toBeGreaterThan(350);
  expect(messages.size).toBeGreaterThan(350);
});

test('every message has its Arabic', () => {
  const missing = [...found].filter(([text]) => !messages.has(text) && !elsewhere.has(text) && !SKIP_TEXT.includes(text)).map(([text, file]) => `${file}: ${text}`);
  expect(missing).toEqual([]);
});

test('an Arabic message uses only values the English one has', () => {
  const wrong = [...messages].filter(([en, ar]) => {
    const values = en.split('{}').length - 1;
    return [...ar.matchAll(/\{(\d)\}/g)].some((m) => Number(m[1]) < 1 || Number(m[1]) > values);
  });
  expect(wrong).toEqual([]);
});
