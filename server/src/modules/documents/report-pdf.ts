import { INK, PAGE, contentWidth, createPdf, paginate, rule, toBuffer, type Pdf } from './pdf.js';
import { formatByType, formatDateTime } from './format.js';
import type { ReportColumn, ReportResult } from '../reports/report.service.js';

/**
 * The report PDF renderer.
 *
 * Generic over the column definitions a report declares, so adding a report adds
 * no rendering code. It receives a finished `ReportResult` — the same object the
 * screen renders and the spreadsheet exports — which is what makes the phase
 * gate hold: the three outputs cannot disagree because there is one source.
 */

/** Header meta lines that describe exactly which data the page is showing. */
function describe(result: ReportResult): string[] {
  // The time zone is not printed. Every date on the page is already rendered
  // in the business zone, so naming it added a line the reader cannot act on.
  const lines = [`Period: ${result.rangeLabel}`];
  if (result.truncated) {
    // Said plainly rather than left implicit: a partial total presented as a
    // complete one is the worst failure a report can have.
    lines.push(`Showing the first ${result.rows.length} rows — totals cover the rows shown only.`);
  }
  return lines;
}

/** The least a text column is given. Below this a name wraps to a column of single words. */
const MIN_TEXT_WIDTH = 60;

/**
 * Column widths.
 *
 * Numbers get a generous allowance because they must not wrap; the text columns
 * share whatever is left, which is where a long product name belongs.
 *
 * The allowance is a ceiling, not a promise. A report with enough numeric
 * columns would otherwise ask for more than the page has: the daily sales sheet
 * wanted 546pt on a 511pt page before it gained a recovery column, and 632pt
 * after — which prints the last column off the edge of the paper, where nobody
 * sees it and nothing reports it. So when the request does not fit, every
 * numeric column is scaled down by the same factor until it does. The widest
 * allowance (86pt) is about 35pt more than a seven-digit amount needs at this
 * size, so there is room to give back.
 *
 * A report that already fits is left exactly as it was: the factor is 1.
 */
export function columnWidths(columns: ReportColumn[], width: number): number[] {
  const NUMERIC_WIDTH: Record<string, number> = { money: 86, quantity: 68, number: 56, date: 74, datetime: 106 };
  const wanted = columns.map((column) => NUMERIC_WIDTH[column.format] ?? 0);
  const flexible = wanted.filter((value) => value === 0).length;
  const used = wanted.reduce((sum, value) => sum + value, 0);

  const available = width - flexible * MIN_TEXT_WIDTH;
  const scale = used > available && used > 0 ? Math.max(available, 0) / used : 1;
  const numeric = wanted.map((value) => value * scale);

  const left = width - numeric.reduce((sum, value) => sum + value, 0);
  const share = flexible > 0 ? Math.max(left / flexible, MIN_TEXT_WIDTH) : 0;
  return numeric.map((value, index) => (wanted[index] === 0 ? share : value));
}

function alignOf(column: ReportColumn): 'left' | 'right' {
  return column.format === 'text' ? 'left' : 'right';
}

function head(doc: Pdf, columns: ReportColumn[], widths: number[], y: number): number {
  const width = contentWidth(doc);
  doc.save().fillColor(INK.band).rect(PAGE.margin, y, width, 18).fill().restore();

  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(INK.muted);
  let x = PAGE.margin;
  columns.forEach((column, index) => {
    const columnWidth = widths[index] ?? 60;
    doc.text(column.header.toUpperCase(), x + 4, y + 5.5, {
      width: columnWidth - 8,
      align: alignOf(column),
      lineBreak: false,
      ellipsis: true,
    });
    x += columnWidth;
  });

  return y + 18;
}

function title(doc: Pdf, result: ReportResult, y: number): number {
  const width = contentWidth(doc);

  doc.font('Helvetica-Bold').fontSize(15).fillColor(INK.text);
  doc.text(result.title, PAGE.margin, y, { width });

  doc.font('Helvetica').fontSize(8.5).fillColor(INK.muted);
  doc.text(result.description, PAGE.margin, doc.y + 2, { width: width * 0.7 });
  doc.text(describe(result).join('   ·   '), PAGE.margin, doc.y + 3, { width });

  const bottom = doc.y + 8;
  rule(doc, bottom, PAGE.margin, PAGE.margin + width);
  return bottom + 10;
}

export async function renderReportPdf(result: ReportResult): Promise<Buffer> {
  const doc = createPdf(result.title, 'Naimat Traders', 'landscape');
  const width = contentWidth(doc);
  const widths = columnWidths(result.columns, width);

  let y = title(doc, result, PAGE.margin);
  y = head(doc, result.columns, widths, y);

  const limit = doc.page.height - PAGE.margin - 40;
  const ROW = 16;

  if (result.rows.length === 0) {
    doc.font('Helvetica-Oblique').fontSize(9).fillColor(INK.muted);
    doc.text('No records matched this filter.', PAGE.margin + 4, y + 8, { width });
    y += 28;
  }

  for (const row of result.rows) {
    if (y + ROW > limit) {
      doc.addPage();
      y = head(doc, result.columns, widths, PAGE.margin);
    }

    doc.font('Helvetica').fontSize(8).fillColor(INK.text);
    let x = PAGE.margin;
    result.columns.forEach((column, index) => {
      const columnWidth = widths[index] ?? 60;
      doc.text(formatByType(row[column.key], column.format, result.timezone), x + 4, y + 4.5, {
        width: columnWidth - 8,
        align: alignOf(column),
        lineBreak: false,
        ellipsis: true,
      });
      x += columnWidth;
    });

    y += ROW;
    rule(doc, y, PAGE.margin, PAGE.margin + width);
  }

  // Totals row. Kept with the table it belongs to, not stranded on a fresh page.
  if (Object.keys(result.totals).length > 0) {
    if (y + 26 > limit) {
      doc.addPage();
      y = head(doc, result.columns, widths, PAGE.margin);
    }

    doc.save().fillColor(INK.band).rect(PAGE.margin, y, width, 20).fill().restore();
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK.text);

    let x = PAGE.margin;
    result.columns.forEach((column, index) => {
      const columnWidth = widths[index] ?? 60;
      const total = result.totals[column.key];
      const text = total === undefined ? (index === 0 ? 'Total' : '') : formatByType(total, column.format, result.timezone);
      doc.text(text, x + 4, y + 6, { width: columnWidth - 8, align: alignOf(column), lineBreak: false });
      x += columnWidth;
    });

    y += 20;
  }

  paginate(doc, `Naimat Traders · ${result.title} · Generated ${formatDateTime(result.generatedAt, result.timezone)}`);

  return toBuffer(doc);
}
