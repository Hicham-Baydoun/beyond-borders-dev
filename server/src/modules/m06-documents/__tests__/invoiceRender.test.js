// Printing an invoice form: wrapping, shortening and tables across pages (no database needed).
const { INVOICE_PAGE, INVOICE_ROW_HEIGHT } = require('@bb/shared');
const { createPdf, textWidth } = require('../../../adapters/pdf');
const { renderLayout } = require('../invoiceLayout');

const text = (buffer) => buffer.toString('latin1');
const count = (s, part) => s.split(part).length - 1;

describe('text in its box', () => {
  test('a word wider than the box is cut into pieces that fit; no letter is lost', () => {
    const pdf = createPdf();
    const lines = pdf.wrapText('Email: rana.khoury.travels@example-agency.com', 10, false, 60);
    expect(lines.join('').replace(/ /g, '')).toBe('Email:rana.khoury.travels@example-agency.com');
    for (const line of lines) expect(textWidth(line, 10, false)).toBeLessThanOrEqual(60);
    // Wide letters: twelve m's do not fit in 60 points, so the piece is shorter (the "x" width cut them at 12).
    for (const line of pdf.wrapText('m'.repeat(30), 10, false, 60)) expect(textWidth(line, 10, false)).toBeLessThanOrEqual(60);
    expect(pdf.wrapText('Hamra Street, Beirut', 10, false, 495)).toEqual(['Hamra Street, Beirut']); // ordinary text unchanged
  });

  test('shortened text never runs past its box; a box too narrow even for "..." prints nothing', () => {
    const pdf = createPdf();
    pdf.drawText(0, { x: 50, top: 50, text: 'Cappadocia Balloon Weekend', size: 10, width: 60 });
    pdf.drawText(0, { x: 50, top: 70, text: 'AB', size: 36, width: 5, align: 'right' });
    const out = text(pdf.toBuffer());
    const cut = out.match(/\(([^)]*\.\.\.)\) Tj/)[1];
    expect(textWidth(cut, 10, false)).toBeLessThanOrEqual(60);
    expect(out).not.toContain('(A...)');
    expect(out).toContain('() Tj');
  });
});

describe('a table across pages', () => {
  test('the header repeats when a row starts exactly at the page break', () => {
    const size = 10;
    const row = size * INVOICE_ROW_HEIGHT;
    const bottom = INVOICE_PAGE.height - INVOICE_PAGE.margin;
    // Header + 10 rows end exactly at the bottom margin: row 11 starts the next page.
    const y = bottom - row * 11;
    const travelers = Array.from({ length: 14 }, (_, i) => ({ fullName: `Traveler ${i + 1}` }));
    const layout = { elements: [{ id: 't', type: 'table', x: 50, y, width: 495, entity: 'travelers', size, columns: [{ field: 'fullName', label: 'Traveler name', weight: 1, align: 'left' }] }] };
    const out = text(renderLayout(layout, { travelers }));
    expect(Number(out.match(/\/Type \/Pages .*\/Count (\d+)/)[1])).toBe(2);
    expect(count(out, '(Traveler name)')).toBe(2);
    expect(count(out, '(Traveler 14)')).toBe(1);
  });
});
