import { ICON, INK, PAGE, PRINT, contentWidth, createPdf, drawIcon, paginate, rule, toBuffer, type Pdf } from './pdf.js';
import { formatByType, formatDateTime } from './format.js';
import { imageSize } from './logo.js';
import { URDU, urduPicture, urduWidth, type Picture } from './urdu-text.js';
import type { InvoiceDocumentBusiness } from './invoice-document.service.js';
import type { ColumnFormat, ReportColumn, ReportResult } from '../reports/report.service.js';

/**
 * The report PDF renderer.
 *
 * Generic over the column definitions a report declares, so adding a report adds
 * no rendering code. It receives a finished `ReportResult` — the same object the
 * screen renders and the spreadsheet exports — which is what makes the phase
 * gate hold: the three outputs cannot disagree because there is one source.
 *
 * The first page carries the shop's letterhead, as the invoice and the statement do. The
 * table's rows grow to hold what is in them: a long name wraps inside its column and pushes
 * its row down, where it used to print over the row below. Figures never wrap, and Urdu is
 * set by Skia, since the standard faces have no Urdu letters.
 */

/** What a report prints of the shop: the letterhead the invoice and the statement carry too. */
export type ReportLetterhead = Pick<InvoiceDocumentBusiness, 'name' | 'address' | 'phones' | 'logo'>;

/** Figures: set on one line, at the width their widest value needs. */
const FIGURES: ReadonlySet<ColumnFormat> = new Set(['money', 'quantity', 'number', 'date', 'datetime']);
/** Read from the right, so the digits of a column line up. Dates read from the left, like text. */
const RIGHT_ALIGNED: ReadonlySet<ColumnFormat> = new Set(['money', 'quantity', 'number']);

/** Space either side of a cell's text, in points. */
const CELL_PAD = 4;
/** Space above a row's text, and below it: the line's own descent already leaves a little. */
const ROW_TOP = 4.5;
const ROW_BOTTOM = 2.5;
const MIN_ROW = 16;
/** Type sizes for the table, largest first: smaller type is tried before any figure would wrap. */
const SIZES = [8, 7.5, 7, 6.5, 6] as const;
/** Headings are set a little smaller than the body, in bold capitals. */
const HEADING_RATIO = 0.94;
/** The widest a text column asks for before it wraps instead: about 55 characters at body size. */
const TEXT_CAP = 240;
/** The narrowest a text column is squeezed to, unless its longest word is narrower still. */
const TEXT_FLOOR = 60;
/** Pixels to the point for Urdu set by Skia: about 288 dots to the inch, plenty for an office printer. */
const URDU_SCALE = 4;
/** The box the logo is fitted into: as tall as the name and two lines of contact, never so wide it crowds them. */
const LOGO = { width: 140, height: 46 };
/** The report's own panel on the right of the letterhead. */
const PANEL_WIDTH = 250;

const alignOf = (format: ColumnFormat): 'left' | 'right' => (RIGHT_ALIGNED.has(format) ? 'right' : 'left');
const headingOf = (column: ReportColumn): string => column.header.toUpperCase();
const inner = (width: number): number => Math.max(width - CELL_PAD * 2, 4);
const sum = (values: number[]): number => values.reduce((total, value) => total + value, 0);

// --- Column widths -------------------------------------------------------------------------

/** How wide text sets on one line, in points; `bold` for a heading or a total. */
export type Measure = (text: string, bold: boolean) => number;

interface Need {
  /** The width that sets every value of the column on one line, within the cap. */
  want: number;
  /** The narrowest it may be set: a figure's whole width; a text column's floor. */
  least: number;
  figure: boolean;
}

function needs(columns: ReportColumn[], cells: string[][], measure: Measure, totals: string[]): Need[] {
  const pad = CELL_PAD * 2;
  const longestWord = (text: string, bold: boolean): number =>
    Math.max(0, ...text.split(/\s+/).filter(Boolean).map((word) => measure(word, bold)));

  return columns.map((column, index) => {
    const heading = headingOf(column);
    const values = cells.map((row) => row[index] ?? '').filter((value) => value !== '');
    const total = totals[index] ?? '';
    // A heading may wrap between its words; a figure may not wrap at all.
    const headingWord = longestWord(heading, true);
    const totalWidth = total ? measure(total, true) : 0;
    if (FIGURES.has(column.format)) {
      const width = Math.max(headingWord, totalWidth, ...values.map((value) => measure(value, false))) + pad;
      return { want: width, least: width, figure: true };
    }
    const widest = Math.max(measure(heading, true), totalWidth, ...values.map((value) => measure(value, false)));
    const want = Math.min(TEXT_CAP, widest) + pad;
    const word = Math.max(0, ...values.map((value) => longestWord(value, false)));
    const least = Math.min(want, Math.max(headingWord, totalWidth, Math.min(word, TEXT_FLOOR)) + pad);
    return { want, least, figure: false };
  });
}

function fit(list: Need[], width: number): number[] | null {
  const figures = sum(list.filter((need) => need.figure).map((need) => need.want));
  const text = list.filter((need) => !need.figure);

  if (text.length === 0) {
    if (figures > width + 0.001) return null;
    // A table of figures alone still spans the page: the spare room is shared out evenly.
    const spare = (width - figures) / list.length;
    return list.map((need) => need.want + spare);
  }

  const room = width - figures;
  const wanted = sum(text.map((need) => need.want));
  if (wanted <= room) {
    // Everything sets on one line. The spare room goes to the text, in proportion to what it holds.
    return list.map((need) => (need.figure ? need.want : need.want + ((room - wanted) * need.want) / wanted));
  }
  if (sum(text.map((need) => need.least)) > room + 0.001) return null;

  // The text must wrap. Each text column gives way in proportion to what it asked for, none below
  // its floor: a column that reaches its floor stays there, and the others share what is left.
  const widths = new Map<Need, number>();
  let free = text;
  while (free.length > 0) {
    const settled = sum([...widths.values()]);
    const scale = (room - settled) / sum(free.map((need) => need.want));
    const floored = free.filter((need) => need.want * scale < need.least);
    if (floored.length === 0) {
      for (const need of free) widths.set(need, need.want * scale);
      break;
    }
    for (const need of floored) widths.set(need, need.least);
    free = free.filter((need) => !floored.includes(need));
  }
  return list.map((need) => (need.figure ? need.want : (widths.get(need) ?? need.least)));
}

/**
 * Column widths, from what the columns hold.
 *
 * A figure — an amount, a count, a date — gets exactly the width its widest value needs and
 * never wraps: an amount broken over two lines, or cut short, is an amount misread. The text
 * columns share the rest by how much each holds, so a phone number is not handed an address's
 * width; text too long for its share wraps, and its row grows to hold it.
 *
 * Null when not even the narrowest layout fits — every figure whole and every text column at
 * its floor — so the caller can try smaller type. Exported so the rule can be tested directly.
 */
export function columnWidths(
  columns: ReportColumn[],
  cells: string[][],
  width: number,
  measure: Measure,
  totals: string[] = [],
): number[] | null {
  return fit(needs(columns, cells, measure, totals), width);
}

// --- The table -----------------------------------------------------------------------------

interface Table {
  /** The body's type size; headings are set a little smaller. */
  size: number;
  widths: number[];
}

/** A measure at one type size, remembering what it has measured: a report repeats its values. */
function measureAt(doc: Pdf, size: number): Measure {
  const known = new Map<string, number>();
  return (text, bold) => {
    const key = `${bold ? 'b' : 'r'}|${text}`;
    let width = known.get(key);
    if (width === undefined) {
      width = URDU.test(text)
        ? urduWidth(text, { size, weight: bold ? 700 : 400 })
        : doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(size).widthOfString(text);
      known.set(key, width);
    }
    return width;
  };
}

/** The largest type at which every figure sets whole; failing that, the whole grid scaled to the page. */
function planTable(doc: Pdf, columns: ReportColumn[], cells: string[][], totals: string[], width: number): Table {
  for (const size of SIZES) {
    const widths = columnWidths(columns, cells, width, measureAt(doc, size), totals);
    if (widths) return { size, widths };
  }
  // More columns than even the smallest type can hold. The grid is scaled as one unit, so the
  // last columns are never pushed off the paper, where nobody sees them and nothing says so.
  const size = SIZES[SIZES.length - 1]!;
  const list = needs(columns, cells, measureAt(doc, size), totals);
  const narrowest = sum(list.map((need) => need.least));
  return { size, widths: list.map((need) => (need.least * width) / narrowest) };
}

/** One cell as it will be set: its text, or the Urdu in it set as a picture, and how tall it is. */
interface Cell {
  text: string;
  picture: Picture | null;
  height: number;
  align: 'left' | 'right';
}

function layoutCell(doc: Pdf, text: string, column: ReportColumn, width: number, size: number, pictures: Map<string, Picture>): Cell {
  if (!text) return { text, picture: null, height: 0, align: alignOf(column.format) };
  if (URDU.test(text)) {
    const key = `${size}|${width}|${text}`;
    let picture = pictures.get(key);
    if (!picture) {
      picture = urduPicture(text, { size, weight: 400 }, inner(width), URDU_SCALE);
      pictures.set(key, picture);
    }
    // Urdu reads from the right, so it sits against the right edge of its column.
    return { text, picture, height: picture.height, align: 'right' };
  }
  const align = alignOf(column.format);
  doc.font('Helvetica').fontSize(size);
  return { text, picture: null, height: doc.heightOfString(text, { width: inner(width), align }), align };
}

/** The column headings, wrapped where a heading is wider than its column. Returns the y below them. */
function head(doc: Pdf, columns: ReportColumn[], table: Table, y: number): number {
  const width = contentWidth(doc);
  const size = table.size * HEADING_RATIO;
  doc.font('Helvetica-Bold').fontSize(size);
  const heights = columns.map((column, index) =>
    doc.heightOfString(headingOf(column), { width: inner(table.widths[index] ?? 0), align: alignOf(column.format) }),
  );
  const height = Math.max(18, Math.max(...heights) + 11);

  doc.save().fillColor(PRINT.white).rect(PAGE.margin, y, width, height).fill().restore();
  rule(doc, y, PAGE.margin, PAGE.margin + width, PRINT.tableRuleWidth);

  doc.font('Helvetica-Bold').fontSize(size).fillColor(PRINT.black);
  let x = PAGE.margin;
  columns.forEach((column, index) => {
    const columnWidth = table.widths[index] ?? 0;
    doc.text(headingOf(column), x + CELL_PAD, y + 5.5, { width: inner(columnWidth), align: alignOf(column.format) });
    x += columnWidth;
  });

  rule(doc, y + height, PAGE.margin, PAGE.margin + width, PRINT.tableRuleWidth);
  return y + height;
}

// --- The letterhead ------------------------------------------------------------------------

/** Draws the logo fitted into its box at its own proportions. Returns its width, 0 when there is none. */
function drawLogo(doc: Pdf, bytes: Buffer | null, x: number, y: number): { width: number; height: number } {
  const size = bytes ? imageSize(bytes) : null;
  if (!bytes || !size || size.width === 0 || size.height === 0) return { width: 0, height: 0 };
  const scale = Math.min(LOGO.width / size.width, LOGO.height / size.height);
  const width = size.width * scale;
  const height = size.height * scale;
  try {
    doc.image(bytes, x, y, { width, height });
    return { width, height };
  } catch {
    // Bytes that only look like a PNG or a JPEG: the report prints without the logo.
    return { width: 0, height: 0 };
  }
}

/**
 * The shop's letterhead, as the invoice and the statement have it — the logo, the name and how
 * to reach the shop — and on the right the report's own panel: what it is and the period it
 * covers. Returns the y below the box.
 */
function letterhead(doc: Pdf, result: ReportResult, shop: ReportLetterhead): number {
  const left = PAGE.margin;
  const width = contentWidth(doc);
  const right = left + width;
  const top = PAGE.margin;
  const pad = 8;
  const panelX = right - PANEL_WIDTH;

  const logo = drawLogo(doc, shop.logo, left + pad, top + pad);
  const textLeft = left + pad + (logo.width > 0 ? logo.width + 10 : 0);
  const textWidth = panelX - textLeft - pad;

  doc.fillColor(INK.text).font('Helvetica-Bold').fontSize(15);
  doc.text(shop.name, textLeft, top + pad, { width: textWidth });

  doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
  const contact: { icon: string; text: string }[] = [];
  if (shop.address) contact.push({ icon: ICON.pin, text: shop.address });
  if (shop.phones.length > 0) contact.push({ icon: ICON.phone, text: shop.phones.join('  ·  ') });
  let contactY = doc.y + 3;
  for (const row of contact) {
    drawIcon(doc, row.icon, textLeft, contactY + 0.6, 7.5, INK.muted);
    doc.text(row.text, textLeft + 11.5, contactY, { width: textWidth - 11.5 });
    contactY = doc.y + 1.5;
  }
  const leftBottom = Math.max(doc.y, top + pad + logo.height);

  // The panel is measured first, so the box grows for a title long enough to need two lines.
  const panelText = PANEL_WIDTH - 16;
  const period = `Period: ${result.rangeLabel}`;
  doc.font('Helvetica-Bold').fontSize(13);
  const titleHeight = doc.heightOfString(result.title, { width: panelText, align: 'center' });
  doc.font('Helvetica').fontSize(8);
  const periodHeight = doc.heightOfString(period, { width: panelText, align: 'center' });
  const panelHeight = titleHeight + 4 + periodHeight;

  const bottom = Math.max(leftBottom, top + pad + panelHeight) + pad;
  const height = bottom - top;
  doc.save().lineWidth(0.6).strokeColor(INK.line).rect(left, top, width, height).stroke().restore();
  doc.save().lineWidth(0.6).strokeColor(INK.line).moveTo(panelX, top).lineTo(panelX, bottom).stroke().restore();

  const panelY = top + (height - panelHeight) / 2;
  doc.font('Helvetica-Bold').fontSize(13).fillColor(INK.text);
  doc.text(result.title, panelX + 8, panelY, { width: panelText, align: 'center' });
  doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
  doc.text(period, panelX + 8, panelY + titleHeight + 4, { width: panelText, align: 'center' });

  return bottom;
}

// --- The document --------------------------------------------------------------------------

export async function renderReportPdf(result: ReportResult, shop: ReportLetterhead): Promise<Buffer> {
  const doc = createPdf(result.title, shop.name, 'landscape');
  const width = contentWidth(doc);
  const { columns, timezone } = result;

  const cells = result.rows.map((row) => columns.map((column) => formatByType(row[column.key], column.format, timezone)));
  const hasTotals = Object.keys(result.totals).length > 0;
  const totals = hasTotals
    ? columns.map((column, index) => {
        const total = result.totals[column.key];
        return total === undefined ? (index === 0 ? 'Total' : '') : formatByType(total, column.format, timezone);
      })
    : [];
  const table = planTable(doc, columns, cells, totals, width);

  let y = letterhead(doc, result, shop) + 8;
  doc.font('Helvetica').fontSize(8.5).fillColor(INK.muted);
  doc.text(result.description, PAGE.margin, y, { width });
  if (result.truncated) {
    // Said plainly rather than left implicit: a partial total presented as a
    // complete one is the worst failure a report can have.
    doc.font('Helvetica-Bold').fillColor(INK.text);
    doc.text(`Showing the first ${result.rows.length} rows — totals cover the rows shown only.`, PAGE.margin, doc.y + 2, { width });
  }
  y = head(doc, columns, table, doc.y + 8);

  const limit = doc.page.height - PAGE.margin - PRINT.footerReserve - 4;
  const pictures = new Map<string, Picture>();

  if (result.rows.length === 0) {
    doc.font('Helvetica-Oblique').fontSize(9).fillColor(INK.muted);
    doc.text('No records matched this filter.', PAGE.margin + CELL_PAD, y + 8, { width });
    y += 28;
  }

  cells.forEach((row) => {
    const set = columns.map((column, index) => layoutCell(doc, row[index] ?? '', column, table.widths[index] ?? 0, table.size, pictures));
    let height = Math.max(MIN_ROW, ROW_TOP + Math.max(...set.map((cell) => cell.height)) + ROW_BOTTOM);
    if (y + height > limit) {
      doc.addPage();
      y = head(doc, columns, table, PAGE.margin);
    }
    // A row taller than a whole page — a note pasted into a name — is cut at the foot of the
    // page, with an ellipsis, rather than left to run over the footer and off the paper.
    const clipped = y + height > limit;
    if (clipped) height = limit - y;

    let x = PAGE.margin;
    set.forEach((cell, index) => {
      const columnWidth = table.widths[index] ?? 0;
      if (cell.picture) {
        doc.image(cell.picture.png, x + columnWidth - CELL_PAD - cell.picture.width, y + ROW_TOP - 1, {
          width: cell.picture.width,
          height: cell.picture.height,
        });
      } else if (cell.text) {
        doc.font('Helvetica').fontSize(table.size).fillColor(INK.text);
        doc.text(cell.text, x + CELL_PAD, y + ROW_TOP, {
          width: inner(columnWidth),
          align: cell.align,
          ...(clipped ? { height: height - ROW_TOP - ROW_BOTTOM, ellipsis: true } : {}),
        });
      }
      x += columnWidth;
    });

    y += height;
    rule(doc, y, PAGE.margin, PAGE.margin + width);
  });

  // Totals row. Kept with the table it belongs to, not stranded on a fresh page.
  if (hasTotals) {
    const height = 20;
    if (y + height > limit) {
      doc.addPage();
      y = head(doc, columns, table, PAGE.margin);
    }

    rule(doc, y, PAGE.margin, PAGE.margin + width, PRINT.tableRuleWidth);
    doc.save().fillColor(PRINT.white).rect(PAGE.margin, y, width, height).fill().restore();
    doc.font('Helvetica-Bold').fontSize(table.size).fillColor(PRINT.black);

    let x = PAGE.margin;
    columns.forEach((column, index) => {
      const columnWidth = table.widths[index] ?? 0;
      const label = result.totals[column.key] === undefined;
      doc.text(totals[index] ?? '', x + CELL_PAD, y + 6, {
        width: inner(columnWidth),
        align: label ? 'left' : alignOf(column.format),
        lineBreak: false,
      });
      x += columnWidth;
    });

    y += height;
    rule(doc, y, PAGE.margin, PAGE.margin + width, PRINT.tableRuleWidth);
  }

  paginate(doc, `${shop.name} · ${result.title} · Generated ${formatDateTime(result.generatedAt, timezone)}`);

  return toBuffer(doc);
}
