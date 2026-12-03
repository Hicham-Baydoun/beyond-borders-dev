// PDF adapter (FR-PAY-05 invoices and itineraries, FR-REP-03 report exports, DOC-03). The only code that writes PDF.
//
// A small writer for A4 documents. It covers what our documents use: headings, paragraphs that wrap, table rows
// with right-aligned amounts, horizontal rules, page breaks and the agency logo. Laid-out documents (the invoice
// layout head office designs) draw at exact positions instead, with drawText(), drawLine() and drawLogo().
//
// Fonts (DOC-03, KAN-102):
// - Latin text prints with the standard PDF fonts Helvetica and Helvetica-Bold (WinAnsi), so an English document
//   needs no font file and its text stays readable in the file as "(text) Tj".
// - A line with letters Helvetica can't print (an Arabic name) prints with IBM Plex Sans Arabic instead
//   (assets/fonts, SIL Open Font License). Only the letters the document uses are embedded. fontkit joins the Arabic
//   letters, bidi-js puts right-to-left words in reading order, and a ToUnicode map keeps the text searchable.
// - A character neither font has (an emoji) prints as "?".
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const PAGE = { width: 595.28, height: 841.89 }; // A4 in points
const MARGIN = 50;
const LINE = 1.35; // line height, times the font size
const ASSETS = path.join(__dirname, '..', '..', 'assets');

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
// What Helvetica prints: Latin-1, plus three typographic marks it prints as "-", "-" and "'".
const HELVETICA = /^[\x20-\x7e\xa0-\xff–—’]$/;
const latin1 = (s) => String(s).replace(/[^\x20-\x7e\xa0-\xff]/g, (c) => (c === '–' || c === '—' ? '-' : c === '’' ? "'" : '?'));
const escape = (s) => latin1(s).replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

// ---------- The Unicode font (DOC-03) ----------
// Loaded the first time a document needs it, so an English-only server never reads the font files.
const FONT_FILES = { regular: 'IBMPlexSansArabic-Regular.ttf', bold: 'IBMPlexSansArabic-Bold.ttf' };
const fonts = {};
function unicodeFont(bold) {
  const key = bold ? 'bold' : 'regular';
  fonts[key] ??= require('fontkit').openSync(path.join(ASSETS, 'fonts', FONT_FILES[key]));
  return fonts[key];
}
let bidiEngine;
const bidi = () => (bidiEngine ??= require('bidi-js')());

// The text as it will print: a character neither font has becomes "?" (one per UTF-16 unit, so an emoji is "??",
// as before). Line breaks stay, for wrap() to split on.
function clean(s) {
  let out = '';
  for (const ch of String(s)) {
    const cp = ch.codePointAt(0);
    // Invisible direction marks (some locales put them around amounts) print nothing, not "?".
    if (cp === 0x61c || cp === 0x200e || cp === 0x200f || (cp >= 0x202a && cp <= 0x202e) || (cp >= 0x2066 && cp <= 0x2069)) continue;
    if (ch === '\n' || HELVETICA.test(ch)) out += ch;
    else if (cp > 0x9f && unicodeFont(false).hasGlyphForCodePoint(cp)) out += ch;
    else out += '?'.repeat(ch.length);
  }
  return out;
}
const isPlain = (s) => [...s].every((ch) => HELVETICA.test(ch));

// One line in the Unicode font: its glyphs in the order they appear left to right, and its width (font units).
// direction: the line's base direction, the document's ('ltr' for an English document: an Arabic name in a sentence
// reads in place; 'rtl' for an Arabic one).
// The line is split into runs of one direction (Unicode bidi levels); each run is shaped on its own, so Arabic letters
// join, and the runs are put in visual order (rule L2: from the highest level down, reverse each stretch at or above it).
const shaped = new Map();
function shape(s, bold, direction = 'ltr') {
  const key = `${direction}${bold ? 'b' : 'r'}${s}`;
  if (shaped.has(key)) return shaped.get(key);
  const font = unicodeFont(bold);
  const engine = bidi();
  const { levels } = engine.getEmbeddingLevels(s, direction);
  const chars = [...s];
  // Brackets in a right-to-left run face the other way: "(" prints as ")".
  const mirrored = engine.getMirroredCharactersMap(s, levels);
  let text = '';
  let unit = 0;
  const levelOf = [];
  chars.forEach((ch) => {
    text += mirrored.get(unit) ?? ch;
    levelOf.push(levels[unit]);
    unit += ch.length;
  });
  const runs = [];
  [...text].forEach((ch, i) => {
    const last = runs[runs.length - 1];
    if (last && last.level === levelOf[i]) last.text += ch;
    else runs.push({ level: levelOf[i], text: ch });
  });
  for (const run of runs) {
    const layout = font.layout(run.text, undefined, undefined, undefined, run.level % 2 ? 'rtl' : 'ltr');
    run.glyphs = layout.glyphs.map((glyph, i) => ({ glyph, ...layout.positions[i] }));
  }
  const odd = runs.map((r) => r.level).filter((l) => l % 2);
  if (odd.length) {
    const lowest = Math.min(...odd);
    for (let level = Math.max(...runs.map((r) => r.level)); level >= lowest; level -= 1) {
      for (let i = 0; i < runs.length; ) {
        if (runs[i].level < level) {
          i += 1;
          continue;
        }
        let j = i;
        while (j < runs.length && runs[j].level >= level) j += 1;
        runs.splice(i, j - i, ...runs.slice(i, j).reverse());
        i = j;
      }
    }
  }
  const glyphs = runs.flatMap((r) => r.glyphs);
  const result = { glyphs, width: glyphs.reduce((n, g) => n + g.xAdvance, 0), unitsPerEm: font.unitsPerEm };
  if (shaped.size > 2000) shaped.clear();
  shaped.set(key, result);
  return result;
}

// The width the PDF really prints (an emoji prints as "??"; Arabic in the Unicode font).
// (The width of a line does not depend on its direction.)
const textWidth = (s, size, bold) => {
  const str = clean(s);
  if (!isPlain(str)) {
    const { width, unitsPerEm } = shape(str, bold);
    return (width * size) / unitsPerEm;
  }
  const w = WIDTHS[bold ? 'bold' : 'regular'];
  let units = 0;
  for (const ch of latin1(str)) units += w[ch] ?? 556;
  return (units * size) / 1000;
};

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

// Lines are made in reading order (a right-to-left line is put in visual order only when it prints).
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

// ---------- The agency logo ----------
// assets/agency-logo.png: an 8-bit RGB PNG (no transparency, not interlaced). Its compressed data goes into the PDF
// as it is, with the PNG predictor, so no image library is needed. Replace the file to change the logo.
let logo;
function agencyLogo() {
  if (logo) return logo;
  const file = path.join(ASSETS, 'agency-logo.png');
  const buf = fs.readFileSync(file);
  const idat = [];
  let header;
  for (let pos = 8; pos < buf.length; ) {
    const length = buf.readUInt32BE(pos);
    const type = buf.toString('latin1', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + length);
    if (type === 'IHDR') header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], color: data[9], interlace: data[12] };
    if (type === 'IDAT') idat.push(data);
    if (type === 'IEND') break;
    pos += 12 + length;
  }
  if (!header || header.depth !== 8 || header.color !== 2 || header.interlace !== 0) {
    throw new Error(`${file} must be an 8-bit RGB PNG without transparency or interlacing.`);
  }
  logo = { width: header.width, height: header.height, data: Buffer.concat(idat) };
  return logo;
}
// The height of the logo printed `width` points wide.
const logoHeight = (width) => (width * agencyLogo().height) / agencyLogo().width;

// ---------- The embedded fonts of one document ----------
// Each document embeds only the glyphs it uses (a subset), numbered from 1 (0 is the font's "missing" glyph).
function embeddedFonts() {
  const used = {};
  return {
    use(bold) {
      const key = bold ? 'bold' : 'regular';
      if (!used[key]) {
        const font = unicodeFont(bold);
        const subset = font.createSubset();
        const text = new Map(); // subset glyph id -> the characters it prints (for ToUnicode)
        used[key] = {
          name: bold ? 'U2' : 'U1',
          tag: bold ? 'BBUNIB' : 'BBUNIA',
          font,
          subset,
          text,
          include(glyph) {
            const id = subset.includeGlyph(glyph);
            if (!text.has(id) && glyph.codePoints?.length) text.set(id, String.fromCodePoint(...glyph.codePoints));
            return id;
          },
        };
      }
      return used[key];
    },
    list: () => Object.values(used),
  };
}

const hex4 = (n) => n.toString(16).padStart(4, '0');
const utf16hex = (s) => [...s].map((ch) => [...Array(ch.length).keys()].map((i) => hex4(ch.charCodeAt(i))).join('')).join('');

function toUnicodeCMap(text) {
  const entries = [...text.entries()].sort((a, b) => a[0] - b[0]);
  const blocks = [];
  for (let i = 0; i < entries.length; i += 100) {
    const chunk = entries.slice(i, i + 100);
    blocks.push(`${chunk.length} beginbfchar\n${chunk.map(([id, s]) => `<${hex4(id)}> <${utf16hex(s)}>`).join('\n')}\nendbfchar`);
  }
  return [
    '/CIDInit /ProcSet findresource begin',
    '12 dict begin',
    'begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /Adobe-Identity-UCS def',
    '/CMapType 2 def',
    '1 begincodespacerange',
    '<0000> <ffff>',
    'endcodespacerange',
    ...blocks,
    'endcmap',
    'CMapName currentdict /CMap defineresource pop',
    'end',
    'end',
  ].join('\n');
}

// direction: 'ltr' (English documents) or 'rtl' (a document in Arabic): the base direction of lines with Arabic. In an
// 'rtl' document text(), row(), rule() and logo() are mirrored: x is measured from the right edge of the page, and a
// cell with align 'right' ends at the left side (KAN-116). The laid-out functions (drawText...) keep page positions.
function createPdf({ title = 'Document', direction = 'ltr' } = {}) {
  const rtl = direction === 'rtl';
  const pages = [];
  const unicode = embeddedFonts();
  let logoUsed = false;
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

  // One line of text with its baseline starting at (x, baseline).
  function show(target, x, baseline, s, size, bold) {
    if (isPlain(s)) {
      target.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${x.toFixed(2)} ${baseline.toFixed(2)} Td (${escape(s)}) Tj ET`);
      return;
    }
    const font = unicode.use(bold);
    const { glyphs, unitsPerEm } = shape(s, bold, direction);
    const k = size / unitsPerEm;
    let pen = x;
    const out = [`BT /${font.name} ${size} Tf`];
    for (const g of glyphs) {
      const gx = pen + g.xOffset * k;
      const gy = baseline + g.yOffset * k;
      out.push(`1 0 0 1 ${gx.toFixed(2)} ${gy.toFixed(2)} Tm <${hex4(font.include(g.glyph))}> Tj`);
      pen += g.xAdvance * k;
    }
    out.push('ET');
    target.push(out.join('\n'));
  }
  const put = (x, str, size, bold) => show(ops, x, y, str, size, bold);
  function placeLogo(target, x, bottom, width) {
    logoUsed = true;
    target.push(`q ${width.toFixed(2)} 0 0 ${logoHeight(width).toFixed(2)} ${x.toFixed(2)} ${bottom.toFixed(2)} cm /Logo Do Q`);
  }

  const doc = {
    // A paragraph that wraps inside the margins (or inside `width` from `x`).
    text(str, { size = 10, bold = false, x = MARGIN, width = PAGE.width - MARGIN - x, color } = {}) {
      for (const line of wrap(clean(str), size, bold, width)) {
        ensure(size * LINE);
        y -= size * LINE;
        if (color) ops.push(`${color.join(' ')} rg`);
        put(rtl ? PAGE.width - x - textWidth(line, size, bold) : x, line, size, bold);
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
        const s = shorten(clean(c.text ?? ''), size, b, c.width);
        const w = textWidth(s, size, b);
        if (rtl) put(c.align === 'right' ? PAGE.width - c.x : PAGE.width - c.x - w, s, size, b);
        else put(c.align === 'right' ? c.x - w : c.x, s, size, b);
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
      const [a, b] = rtl ? [PAGE.width - to, PAGE.width - from] : [from, to];
      ops.push(`0.6 w ${a} ${y.toFixed(2)} m ${b} ${y.toFixed(2)} l S`);
      y -= 4;
      return doc;
    },
    // The agency logo, `width` points wide, at the left margin (or at x).
    logo({ width = 120, x = MARGIN } = {}) {
      const h = logoHeight(width);
      ensure(h);
      y -= h;
      placeLogo(ops, rtl ? PAGE.width - x - width : x, y, width);
      return doc;
    },
    right: PAGE.width - MARGIN,
    left: MARGIN,

    // ---------- Laid-out documents ----------
    // page: 0 for the first page; pages are added as needed. top: points from the top of the page to the top of the
    // line. One line inside [x, x + width], aligned left, center or right, shortened with "..." when too long.
    drawText(page, { x, top, text, size = 10, bold = false, align = 'left', width, gray = false }) {
      const target = pageAt(page);
      const s = shorten(clean(text ?? ''), size, bold, width);
      const w = textWidth(s, size, bold);
      const left = align === 'right' ? x + width - w : align === 'center' ? x + (width - w) / 2 : x;
      if (gray) target.push('0.35 0.35 0.35 rg');
      show(target, left, PAGE.height - top - size, s, size, bold);
      if (gray) target.push('0 0 0 rg');
      return doc;
    },
    drawLine(page, { x, top, width }) {
      const y0 = (PAGE.height - top).toFixed(2);
      pageAt(page).push(`0.6 w ${x.toFixed(2)} ${y0} m ${(x + width).toFixed(2)} ${y0} l S`);
      return doc;
    },
    // The agency logo with its top-left corner at (x, top), `width` points wide.
    drawLogo(page, { x, top, width }) {
      placeLogo(pageAt(page), x, PAGE.height - top - logoHeight(width), width);
      return doc;
    },
    // The lines a text takes inside a width (for laying out before drawing).
    wrapText: (text, size, bold, width) => wrap(clean(text ?? ''), size, bold, width),
    get pageCount() {
      return pages.length;
    },

    toBuffer() {
      const objects = [];
      const add = (body) => objects.push(body) && objects.length; // returns the object number
      const stream = (dict, data) => `<< ${dict} /Length ${data.length} >>\nstream\n${data.toString('latin1')}\nendstream`;
      const catalog = add(null);
      const pagesObj = add(null);
      const fontRefs = [
        `/F1 ${add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')} 0 R`,
        `/F2 ${add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')} 0 R`,
      ];
      // DOC-03: each Unicode font used, as a Type 0 font over a TrueType subset (Identity-H: two bytes per glyph id).
      for (const f of unicode.list()) {
        const file = Buffer.from(f.subset.encode());
        const scale = 1000 / f.font.unitsPerEm;
        const widths = [];
        for (let id = 0; id < f.subset.glyphs.length; id += 1) widths.push(Math.round(f.font.getGlyph(f.subset.glyphs[id]).advanceWidth * scale));
        const name = `${f.tag}+${f.font.postscriptName}`;
        const { minX, minY, maxX, maxY } = f.font.bbox;
        const fontFile = add(stream(`/Filter /FlateDecode /Length1 ${file.length}`, zlib.deflateSync(file)));
        const descriptor = add(
          `<< /Type /FontDescriptor /FontName /${name} /Flags 4 /FontBBox [${[minX, minY, maxX, maxY].map((v) => Math.round(v * scale)).join(' ')}] ` +
            `/ItalicAngle 0 /Ascent ${Math.round(f.font.ascent * scale)} /Descent ${Math.round(f.font.descent * scale)} ` +
            `/CapHeight ${Math.round((f.font.capHeight || f.font.ascent) * scale)} /StemV 80 /FontFile2 ${fontFile} 0 R >>`,
        );
        const cid = add(
          `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /${name} /CIDSystemInfo << /Registry (Adobe) /Ordering (Identity) /Supplement 0 >> ` +
            `/FontDescriptor ${descriptor} 0 R /W [0 [${widths.join(' ')}]] /CIDToGIDMap /Identity >>`,
        );
        const toUnicode = add(stream('', Buffer.from(toUnicodeCMap(f.text), 'latin1')));
        const type0 = add(`<< /Type /Font /Subtype /Type0 /BaseFont /${name} /Encoding /Identity-H /DescendantFonts [${cid} 0 R] /ToUnicode ${toUnicode} 0 R >>`);
        fontRefs.push(`/${f.name} ${type0} 0 R`);
      }
      let xobjects = '';
      if (logoUsed) {
        const { width, height, data } = agencyLogo();
        const image = add(
          stream(
            `/Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 ` +
              `/Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /BitsPerComponent 8 /Columns ${width} >>`,
            data,
          ),
        );
        xobjects = ` /XObject << /Logo ${image} 0 R >>`;
      }
      const info = add(`<< /Title (${escape(title)}) /Producer (Beyond Borders BBTMS) >>`);
      const kids = pages.map((pageOps) => {
        const content = add(stream('', Buffer.from(pageOps.join('\n'), 'latin1')));
        return add(
          `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] ` +
            `/Resources << /Font << ${fontRefs.join(' ')} >>${xobjects} >> /Contents ${content} 0 R >>`,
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

module.exports = { createPdf, textWidth, logoHeight };
