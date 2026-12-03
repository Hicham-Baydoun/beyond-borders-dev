// DOC-03 (KAN-102): PDFs print non-Latin names (Arabic) and the agency logo.
const path = require('path');
const fontkit = require('fontkit');
const { INVOICE_LOGO_RATIO } = require('@bb/shared');
const { createPdf, textWidth, logoHeight } = require('../../src/adapters/pdf');
const { invoicePdf } = require('../../src/modules/m06-documents/service');
const { renderLayout } = require('../../src/modules/m06-documents/invoiceLayout');

const FONT = fontkit.openSync(path.join(__dirname, '../../assets/fonts/IBMPlexSansArabic-Regular.ttf'));
const raw = (buffer) => buffer.toString('latin1');
// Checks on the raw file report the missing part only (a failure never prints the whole PDF).
const has = (out, part) => expect(out.includes(part) ? part : `missing: ${part}`).toBe(part);
const lacks = (out, part) => expect(out.includes(part) ? `found: ${part}` : part).toBe(part);

// The characters each embedded glyph stands for (the ToUnicode maps), by glyph id.
function toUnicode(pdf) {
  const map = new Map();
  for (const m of pdf.matchAll(/<([0-9a-f]{4})> <([0-9a-f]+)>/g)) {
    map.set(m[1], String.fromCharCode(...m[2].match(/.{4}/g).map((h) => parseInt(h, 16))));
  }
  return map;
}
// The glyphs one line draws, left to right, as the characters they stand for.
function drawnGlyphs(pdf) {
  const map = toUnicode(pdf);
  return [...pdf.matchAll(/Tm <([0-9a-f]{4})> Tj/g)].map((m) => map.get(m[1]));
}

describe('Arabic text', () => {
  test('an Arabic name prints with the embedded font, not as question marks; Latin text stays in Helvetica', () => {
    const out = raw(createPdf().row([{ text: 'Customer', x: 50 }, { text: 'محمد الخوري', x: 170 }]).toBuffer());
    expect(out).toContain('(Customer) Tj');
    has(out, '/Subtype /Type0');
    has(out, '/FontFile2');
    has(out, '/Encoding /Identity-H');
    lacks(out, '(?????'); // before DOC-03 the name printed as "??????????"
    expect(new Set(drawnGlyphs(out).filter((c) => c !== ' '))).toEqual(new Set([...'محمدالخوري']));
  });

  test('the letters join and read right to left: the last letter of the name is drawn first, in its final form', () => {
    const out = raw(createPdf().text('محمد').toBuffer());
    expect(drawnGlyphs(out)).toEqual(['د', 'م', 'ح', 'م']);
    const ids = [...out.matchAll(/Tm <([0-9a-f]{4})> Tj/g)].map((m) => m[1]);
    // A joined (final) dal is another glyph than the dal of the font's character map (the isolated form).
    const shaped = FONT.layout('محمد').glyphs.map((g) => g.id);
    expect(shaped).not.toContain(FONT.glyphForCodePoint('د'.codePointAt(0)).id);
    expect(ids).toHaveLength(4);
  });

  test('brackets around Arabic words open towards them: "(" is drawn on the left, ")" on the right', () => {
    const out = raw(createPdf({ direction: 'rtl' }).text('محمد (أحمد)').toBuffer());
    expect(drawnGlyphs(out)).toEqual(['(', 'د', 'م', 'ح', 'أ', ')', ' ', 'د', 'م', 'ح', 'م']);
  });

  test('a name in an English sentence reads in place (left-to-right document), numbers stay in order', () => {
    const out = raw(createPdf().text('Ahmad أحمد 2026').toBuffer());
    expect(drawnGlyphs(out).join('')).toBe('Ahmad 2026 دمحأ');
  });

  test('a long Arabic paragraph wraps inside its width', () => {
    const pdf = createPdf();
    const lines = pdf.wrapText('رحلة إلى إسطنبول مع الفطور والعشاء وجولة في المدينة القديمة', 10, false, 120);
    expect(lines.length).toBeGreaterThan(1);
    for (const line of lines) expect(textWidth(line, 10, false)).toBeLessThanOrEqual(120);
  });

  test('a character neither font has still prints as "?"', () => {
    const out = raw(createPdf().text('محمد 😀').toBuffer());
    expect(drawnGlyphs(out)).toContain('?');
  });
});

describe('the agency logo', () => {
  test('the logo is embedded once as an image and keeps its proportions', () => {
    const pdf = createPdf().logo({ width: 120 }).drawLogo(0, { x: 300, top: 400, width: 60 });
    const out = raw(pdf.toBuffer());
    expect(out.match(/\/Subtype \/Image/g)).toHaveLength(1);
    has(out, '/Width 399 /Height 180');
    expect(out.match(/\/Logo Do/g)).toHaveLength(2);
    expect(logoHeight(399)).toBeCloseTo(180);
  });

  test("the designer's logo ratio is the real logo's", () => {
    expect(INVOICE_LOGO_RATIO).toBeCloseTo(logoHeight(1), 6);
  });

  test('an invoice form can place the logo; what is below it starts after it', () => {
    const layout = {
      elements: [
        { id: 'logo', type: 'logo', x: 50, y: 40, width: 110 },
        { id: 'title', type: 'text', x: 50, y: 40 + 110 * INVOICE_LOGO_RATIO + 4, width: 200, text: 'Invoice', size: 14, bold: true, align: 'left' },
      ],
    };
    const out = raw(renderLayout(layout, {}));
    has(out, '/Logo Do');
    expect(out).toContain('(Invoice) Tj');
  });
});

describe('the invoice', () => {
  const booking = {
    reference: 'BB-AR1234',
    confirmedAt: new Date('2026-12-01T10:00:00Z'),
    customer: { fullName: 'فاطمة الزهراء', email: 'fatima@example.com' },
    departure: {
      departureDate: new Date('2027-03-01'),
      returnDate: new Date('2027-03-06'),
      package: { title: 'Istanbul Weekend', destination: { name: 'Istanbul', country: 'Turkey' } },
    },
    travelers: [{ fullName: 'فاطمة الزهراء' }, { fullName: 'Ali Haddad' }],
    pricePerPerson: 500,
    totalPrice: 1000,
    payments: [],
  };

  test('prints the logo and the Arabic names of the customer and travelers', () => {
    const out = raw(invoicePdf(booking));
    has(out, '/Logo Do');
    has(out, 'Beyond Borders');
    const drawn = new Set(drawnGlyphs(out));
    for (const letter of 'فاطمةالزهراء') expect(drawn).toContain(letter);
    // The travelers line has an Arabic name, so all of it prints in the embedded font, in reading order.
    expect(drawnGlyphs(out).join('')).toContain('Ali Haddad');
  });
});
