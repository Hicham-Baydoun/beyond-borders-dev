// PDF adapter (FR-PAY-05 invoices and itineraries, later report exports FR-REP-03). The only code that writes PDF.
//
// A small writer for text documents on A4 with the 14 standard PDF fonts (Helvetica, Helvetica-Bold), so no
// dependency is needed. It covers what our documents use: headings, paragraphs that wrap, table rows with
// right-aligned amounts, horizontal rules and page breaks. To get images or other alphabets later, swap this file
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

function wrap(text, size, bold, maxWidth) {
  const lines = [];
  for (const paragraph of String(text).split('\n')) {
    let line = '';
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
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
        let s = latin1(c.text ?? '');
        if (c.width && textWidth(s, size, b) > c.width) {
          while (s.length > 1 && textWidth(`${s}...`, size, b) > c.width) s = s.slice(0, -1);
          s = `${s.trimEnd()}...`;
        }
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

module.exports = { createPdf };
