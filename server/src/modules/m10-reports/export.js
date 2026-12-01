// FR-REP-03: every report exports to CSV and PDF from the same shape { title, period, columns, rows, totals }, so a
// new report gets both exports for free.
const { createPdf } = require('../../adapters/pdf');
const { formatUsd } = require('../../lib/format');
const clock = require('../../lib/clock');
const { agencyToday } = require('../../lib/agencyTime');

// "Sales_2027-03" for a whole month, "Sales_2027-03-01_2027-03-15" otherwise.
function fileBase(name, { from, to }) {
  const lastDay = new Date(Date.UTC(Number(to.slice(0, 4)), Number(to.slice(5, 7)), 0)).getUTCDate();
  const wholeMonth = from.slice(0, 7) === to.slice(0, 7) && from.endsWith('-01') && Number(to.slice(8)) === lastDay;
  return `${name}_${wholeMonth ? from.slice(0, 7) : `${from}_${to}`}`;
}

// RFC 4180: values with a comma, quote or line break are quoted, quotes doubled. Amounts stay plain (1170.00).
const csvCell = (v) => {
  const s = String(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

const BOM = String.fromCharCode(0xfeff);

function toCsv(report) {
  const lines = [report.columns.map((c) => csvCell(c.label)).join(',')];
  for (const row of report.rows) lines.push(report.columns.map((c) => csvCell(row[c.key])).join(','));
  // A UTF-8 byte order mark, so Excel opens Arabic names correctly.
  return `${BOM}${lines.join('\r\n')}\r\n`;
}

function writeReport(pdf, report) {
  pdf.text(report.title, { size: 16, bold: true });
  pdf.text(`Period: ${report.period.from} to ${report.period.to}  ·  Produced on ${agencyToday()} (${clock.now().toISOString().slice(11, 16)} UTC)`, { size: 9 });
  pdf.space(8);
  // Columns share the page width; money columns are right-aligned at the end of their slot.
  const width = (pdf.right - pdf.left) / report.columns.length;
  const cells = (row, bold) =>
    report.columns.map((c, i) => {
      const raw = row[c.key];
      const text = c.money && raw !== c.label ? formatUsd(raw) : String(raw ?? '');
      const right = c.align === 'right';
      return { text: text.length > 28 ? `${text.slice(0, 27)}…` : text, x: right ? pdf.left + width * (i + 1) - 4 : pdf.left + width * i, align: right ? 'right' : 'left', bold };
    });
  pdf.row(cells(Object.fromEntries(report.columns.map((c) => [c.key, c.label])), true), { size: 9 }).rule();
  for (const row of report.rows) pdf.row(cells(row), { size: 9 });
  if (!report.rows.length) pdf.text(report.empty ?? 'Nothing in this period.', { size: 9 });
  pdf.rule().row(cells(report.totals, true), { size: 9 });
  pdf.space(12);
}

function toPdf(report, ...additional) {
  const pdf = createPdf({ title: report.title });
  for (const section of [report, ...additional]) writeReport(pdf, section);
  return pdf.toBuffer();
}

// Sends the report as JSON (default), CSV or PDF. name: the file name's first part, e.g. 'Sales'.
function send(res, report, format, name) {
  if (format === 'csv' || format === 'pdf') {
    const body = format === 'csv' ? toCsv(report) : toPdf(report);
    res.set({
      'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf',
      'Content-Disposition': `attachment; filename="${fileBase(name, report.period)}.${format}"`,
      'Cache-Control': 'private, no-store',
    });
    return res.send(body);
  }
  return res.json({ report });
}

module.exports = { send, toCsv, toPdf, fileBase };
