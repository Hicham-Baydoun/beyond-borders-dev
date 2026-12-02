// PDF adapter: lines wrap by the width of the characters the PDF really prints (Helvetica's AFM widths).
const { createPdf } = require('../../src/adapters/pdf');

// The text lines drawn on the first page, in order.
const lines = (doc) => [...doc.toBuffer().toString('latin1').matchAll(/\((.*?)\) Tj/g)].map((m) => m[1]);

test('a narrow paragraph wraps at the space when the printed text would not fit', () => {
  // Each emoji prints as "??" (WinAnsi has no emoji): "?? ??" is 25 points at size 10, wider than 20.
  expect(lines(createPdf().text('😀 😀', { size: 10, width: 20 }))).toEqual(['??', '??']);
});

test('text that fits stays on one line', () => {
  expect(lines(createPdf().text('Beirut to Paris', { size: 10, width: 200 }))).toEqual(['Beirut to Paris']);
});
