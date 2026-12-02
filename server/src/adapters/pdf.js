// PDF adapter (FR-PAY-05 invoices and itineraries, later report exports FR-REP-03). The only code that writes PDF.
//
// A small writer for text documents on A4 with the 14 standard PDF fonts (Helvetica, Helvetica-Bold), so no
// dependency is needed. It covers what our documents use: headings, paragraphs that wrap, table rows with
// right-aligned amounts, horizontal rules and page breaks. Laid-out documents (the invoice layout head office
// designs) draw at exact positions instead, with drawText() and drawLine(). To get images or other alphabets later, swap this file
// for one built on PDFKit; callers only use createPdf().
//
// Text is encoded as WinAnsi (Latin-1): letters outside it (for example Arabic names) print as "?".

const PAGE = { width: 595.28, height: 841.89 }; // A4 in points
const MARGIN = 50;
const LINE = 1.35; // line height, times the font size

// Helvetica and Helvetica-Bold glyph widths (Adobe AFM, thousandths of an em) for characters 32 to 126, so text is
// wrapped, right-aligned and shortened by its real width. Other characters count as wide as a digit.
const AFM = (list) => Object.fromEntries(list.split(' ').map((w, i) => [String.fromCharCode(32 + i), Number(w)]));
const WIDTHS = {
  regular: AFM(
    '278 278 355 556 556 889 667 191 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 278 278 584 584 584 556 1015 667 667 722 722 667 611 778 722 278 500 667 556 833 722 778 667 778 722 667 611 722 667 944 667 667 611 278 278 278 469 556 333 556 556 500 556 556 278 556 556 222 222 500 222 833 556 556 556 556 333 500 278 556 500 722 500 500 500 334 260 334 584',
  ),
  bold: AFM(
    '278 333 474 556 556 889 722 238 333 333 389 584 278 333 278 278 556 556 556 556 556 556 556 556 556 556 333 333 584 584 584 611 975 722 722 722 722 667 611 778 722 278 556 722 611 833 722 778 667 778 722 667 611 722 667 944 667 667 611 333 278 333 584 556 333 556 611 556 611 556 333 611 611 278 278 556 278 889 611 611 611 611 389 556 333 611 556 778 556 556 500 389 280 389 584',
  ),
};
const latin1 = (s) => String(s).replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => (c === '–' || c === '—' ? '-' : c === '’' ? "'" : '?'));

// Measures the characters the PDF really prints (after latin1: an emoji prints as "??").
const textWidth = (s, size, bold) => {
  const w = WIDTHS[bold ? 'bold' : 'regular'];
  let units = 0;
  for (const ch of latin1(s)) units += w[ch] ?? 556;
  return (units * size) / 1000;
};
const escape = (s) => latin1(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

// A word wider than a whole line (a long email address, a reference) is cut into pieces that fit: no letter is lost.
// Each piece is measured with the real letter widths, so a piece of wide letters (m, w, @) is as short as it must be.
function pieces(word, size, bold, maxWidth) {
  if (textWidth(word, size, bold) <= maxWidth) return [word];
  const out = [];
  let piece = '';
  for (const ch of word) {
    if (piece && textWidth(piece + ch, size, bold) > maxWidth) {
      out.push(piece);
      piece = ch;
    } else piece += ch;
  }
  if (piece) out.push(piece);
  return out;
}

function wrap(text, size, bold, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean).flatMap((w) => pieces(w, size, bold, maxWidth))) {
      const next = line ? `${line} ${word}` : word;
      if (line && textWidth(next, size, bold) > maxWidth) {
        lines.push(line);
        line = word;
      } else line = next;
    }
    lines.push(line);
  }
  return lines;
}

// Text longer than width is shortened with "..." so it never runs into the next column. In a box too narrow even
// for "...", nothing is printed rather than text outside the box.
function shorten(s, size, bold, width) {
  if (!width || textWidth(s, size, bold) <= width) return s;
  let out = s;
  while (out.length > 0 && textWidth(`${out}...`, size, bold) > width) out = out.slice(0, -1);
  const cut = `${out.trimEnd()}...`;
  return textWidth(cut, size, bold) <= width ? cut : '';
}

function createPdf({ title = 'Document' } = {}) {
  const pages = [];
  let ops;
  let y;

  function newPage() {
    ops = [];
    pages.push(ops);
    y = PAGE.height - MARGIN;
  }
  newPage();

  const pageAt = (index) => {
    while (pages.length <= index) pages.push([]);
    return pages[index];
  };

  const ensure = (height) => {
    if (y - height < MARGIN) newPage();
  };
  const put = (x, str, size, bold) =>
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${escape(str)}) Tj ET`);

  const doc = {
    // A paragraph that wraps inside the margins (or inside `width` from `x`).
    text(str, { size = 10, bold = false, x = MARGIN, width = PAGE.width - MARGIN - x, color } = {}) {
      for (const line of wrap(str, size, bold, width)) {
        ensure(size * LINE);
        y -= size * LINE;
        if (color) ops.push(`${color.join(' ')} rg`);
        put(x, line, size, bold);
        if (color) ops.push('0 0 0 rg');
      }
      return doc;
    },
    // One table row. cells: [{ text, x, align: 'left' | 'right', bold, width }]. Right-aligned cells end at x.
    // width: the most the text may take; longer text is shortened with "..." so it never runs into the next column.
    row(cells, { size = 10, bold = false } = {}) {
      ensure(size * LINE);
      y -= size * LINE;
      for (const c of cells) {
        const b = c.bold ?? bold;
        const s = shorten(latin1(c.text ?? ''), size, b, c.width);
        put(c.align === 'right' ? c.x - textWidth(s, size, b) : c.x, s, size, b);
      }
      return doc;
    },
    space(points = 8) {
      y -= points;
      if (y < MARGIN) newPage();
      return doc;
    },
    rule({ from = MARGIN, to = PAGE.width - MARGIN } = {}) {
      ensure(6);
      y -= 4;
      ops.push(`0.6 w ${from} ${y.toFixed(2)} m ${to} ${y.toFixed(2)} l S`);
      y -= 4;
      return doc;
    },
    right: PAGE.width - MARGIN,
    left: MARGIN,

    // ---------- Laid-out documents ----------
    // page: 0 for the first page; pages are added as needed. top: points from the top of the page to the top of the
    // line. One line inside [x, x + width], aligned left, center or right, shortened with "..." when too long.
    drawText(page, { x, top, text, size = 10, bold = false, align = 'left', width, gray = false }) {
      const ops = pageAt(page);
      const s = shorten(latin1(text ?? ''), size, bold, width);
      const w = textWidth(s, size, bold);
      const left = align === 'right' ? x + width - w : align === 'center' ? x + (width - w) / 2 : x;
      if (gray) ops.push('0.35 0.35 0.35 rg');
      ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${left.toFixed(2)} ${(PAGE.height - top - size).toFixed(2)} Td (${escape(s)}) Tj ET`);
      if (gray) ops.push('0 0 0 rg');
      return doc;
    },
    drawLine(page, { x, top, width }) {
      const y0 = (PAGE.height - top).toFixed(2);
      pageAt(page).push(`0.6 w ${x.toFixed(2)} ${y0} m ${(x + width).toFixed(2)} ${y0} l S`);
      return doc;
    },
    // The lines a text takes inside a width (for laying out before drawing).
    wrapText: (text, size, bold, width) => wrap(latin1(text ?? ''), size, bold, width),
    get pageCount() {
      return pages.length;
    },

    toBuffer() {
      const objects = [];
      const add = (body) => objects.push(body) && objects.length; // returns the object number
      const catalog = add(null);
      const pagesObj = add(null);
      const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
      const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
      const info = add(`<< /Title (${escape(title)}) /Producer (Beyond Borders BBTMS) >>`);
      const kids = pages.map((pageOps) => {
        const stream = Buffer.from(pageOps.join('\n'), 'latin1');
        const content = add(`<< /Length ${stream.length} >>\nstream\n${stream.toString('latin1')}\nendstream`);
        return add(
          `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] ` +
            `/Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${content} 0 R >>`,
        );
      });
      objects[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
      objects[pagesObj - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

      let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
      const offsets = [];
      objects.forEach((body, i) => {
        offsets.push(Buffer.byteLength(out, 'latin1'));
        out += `${i + 1} 0 obj\n${body}\nendobj\n`;
      });
      const xref = Buffer.byteLength(out, 'latin1');
      out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
      out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
      out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
      return Buffer.from(out, 'latin1');
    },
  };
  return doc;
}

module.exports = { createPdf, textWidth };
