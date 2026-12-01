// CSV cells (lib/format.js): RFC 4180 quoting, and no live formulas from typed names (CSV injection, CWE-1236).
const { csvCell } = require('../../src/lib/format');

test('a name typed like a formula is shown as text, not run by the spreadsheet', () => {
  expect(csvCell('=HYPERLINK("http://evil.example","Click")')).toBe('"\'=HYPERLINK(""http://evil.example"",""Click"")"');
  expect(csvCell('+1 Rana')).toBe("'+1 Rana");
  expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
  expect(csvCell('-Rana')).toBe("'-Rana");
});

test('plain numbers, including negative amounts, stay numbers', () => {
  expect(csvCell('-30.00')).toBe('-30.00');
  expect(csvCell(1170)).toBe('1170');
});

test('commas, quotes and line breaks are quoted; empty values are empty', () => {
  expect(csvCell('Khoury, Rana')).toBe('"Khoury, Rana"');
  expect(csvCell('say "hi"')).toBe('"say ""hi"""');
  expect(csvCell(null)).toBe('');
});
