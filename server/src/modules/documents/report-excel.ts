import ExcelJS from 'exceljs';
import { formatByType, formatDateTime } from './format.js';
import { imageKind, imageSize } from './logo.js';
import { URDU } from './urdu-text.js';
import type { ReportLetterhead } from './report-pdf.js';
import type { ColumnFormat, ReportColumn, ReportResult } from '../reports/report.service.js';

/**
 * The report spreadsheet renderer.
 *
 * Reusable across every report, driven by the same column definitions the table
 * and the PDF use. Numeric columns are written as *numbers*, not strings: a
 * spreadsheet whose totals cannot be re-summed is a screenshot with extra steps.
 * Display precision is handled by a number format, so the cell holds the value
 * and the sheet decides how it reads.
 *
 * Above the table sits the shop's letterhead — its logo, name and contact — and what the
 * report is, so a file that leaves the app still says whose it is and what it covers.
 */

const NUMBER_FORMATS: Record<string, string> = {
  money: '#,##0.00',
  quantity: '#,##0.###',
  number: '#,##0',
  date: 'dd mmm yyyy',
  datetime: 'dd mmm yyyy hh:mm',
};

const NAVY = 'FF131624';
const GREY = 'FF5A6072';
const BAND = 'FFF1F2F6';

/** Figures: written as numbers or dates, on one line. */
const FIGURES: ReadonlySet<ColumnFormat> = new Set(['money', 'quantity', 'number', 'date', 'datetime']);
const RIGHT_ALIGNED: ReadonlySet<ColumnFormat> = new Set(['money', 'quantity', 'number']);

/** Column widths in characters: the widest a text column grows before it wraps, and the narrowest. */
const TEXT_CAP = 50;
const FIGURE_CAP = 30;
const MIN_WIDTH = 10;

/** The logo's height on the sheet, in pixels, and the widest it may be. */
const LOGO = { width: 200, height: 48 };

/**
 * A moment as the shop's clock showed it.
 *
 * A spreadsheet has no time zones: it shows a date exactly as written. So 09:30 UTC is written
 * as 14:30 for a shop in Karachi, the time the screen and the PDF print. A plain calendar date
 * (`2026-09-01`) is a day, not a moment, and is written as it is.
 */
function clockTime(value: string, timeZone: string, withTime: boolean): Date | string {
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (day) return new Date(Date.UTC(Number(day[1]), Number(day[2]) - 1, Number(day[3])));
  const instant = new Date(value);
  if (Number.isNaN(instant.getTime())) return value;
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(instant);
  const part = (type: Intl.DateTimeFormatPartTypes): number => Number(parts.find((entry) => entry.type === type)?.value ?? 0);
  return new Date(
    Date.UTC(
      part('year'),
      part('month') - 1,
      part('day'),
      withTime ? part('hour') : 0,
      withTime ? part('minute') : 0,
      withTime ? part('second') : 0,
    ),
  );
}

/**
 * The cell value for a column.
 *
 * Decimal strings become numbers here — the one place in the codebase where a
 * money string is deliberately turned into a float, because a spreadsheet cell
 * *is* a float and writing the text would break every formula the user writes
 * on top of it. The stored value keeps its full precision; only this copy is
 * converted, and `Decimal(14,2)` sits comfortably inside a double's exact
 * integer range once scaled.
 */
function cellValue(
  raw: string | number | null | undefined,
  column: ReportColumn,
  timeZone: string,
): string | number | Date | null {
  if (raw === null || raw === undefined || raw === '') return null;

  if (column.format === 'money' || column.format === 'quantity' || column.format === 'number') {
    const numeric = Number(raw);
    return Number.isFinite(numeric) ? numeric : String(raw);
  }

  if (column.format === 'date' || column.format === 'datetime') {
    return clockTime(String(raw), timeZone, column.format === 'datetime');
  }

  return String(raw);
}

/** How a cell of the column lines up: text wraps, Urdu reads from the right, figures stay on one line. */
function alignment(column: ReportColumn, text: string): Partial<ExcelJS.Alignment> {
  if (FIGURES.has(column.format)) {
    return { vertical: 'top', horizontal: RIGHT_ALIGNED.has(column.format) ? 'right' : 'left' };
  }
  return URDU.test(text)
    ? { vertical: 'top', horizontal: 'right', wrapText: true, readingOrder: 'rtl' }
    : { vertical: 'top', horizontal: 'left', wrapText: true };
}

/**
 * Column widths in characters, from what each column holds: a figure as wide as its widest
 * value, text up to a cap, past which it wraps. A phone number is no longer given an address's
 * width, nor a long name cut off at the next cell.
 */
function widthsFor(result: ReportResult, totals: string[]): number[] {
  return result.columns.map((column, index) => {
    const values = result.rows.map((row) => formatByType(row[column.key], column.format, result.timezone));
    const longest = Math.max(column.header.length, (totals[index] ?? '').length, ...values.map((value) => value.length));
    const cap = FIGURES.has(column.format) ? FIGURE_CAP : TEXT_CAP;
    return Math.min(cap, Math.max(MIN_WIDTH, longest + 2));
  });
}

/** Adds the logo to the workbook when it is a PNG or a JPEG, which is all a workbook can hold. */
function addLogo(workbook: ExcelJS.Workbook, sheet: ExcelJS.Worksheet, bytes: Buffer | null): number {
  const kind = bytes ? imageKind(bytes) : null;
  const size = bytes ? imageSize(bytes) : null;
  if (!bytes || !kind || !size || size.width === 0 || size.height === 0) return 0;
  const scale = Math.min(LOGO.width / size.width, LOGO.height / size.height);
  const id = workbook.addImage({ base64: bytes.toString('base64'), extension: kind });
  sheet.addImage(id, {
    tl: { col: 0.05, row: 0.1 },
    ext: { width: size.width * scale, height: size.height * scale },
    editAs: 'oneCell',
  });
  // Pixels to points, with a little room below.
  return size.height * scale * 0.75 + 6;
}

export async function renderReportExcel(result: ReportResult, shop: ReportLetterhead): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = shop.name;
  workbook.created = result.generatedAt;

  // Excel refuses sheet names over 31 characters or containing []*?/\:
  const sheetName = result.title.replace(/[[\]*?/\\:]/g, ' ').slice(0, 31);
  const sheet = workbook.addWorksheet(sheetName, {
    pageSetup: {
      // Keep spreadsheet printouts on the same A4/fit-to-page baseline as the
      // PDF documents. ExcelJS page margins are inches; 0.58in is ~42pt.
      paperSize: 9,
      orientation: 'landscape',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      horizontalCentered: true,
      blackAndWhite: true,
      margins: { left: 0.58, right: 0.58, top: 0.58, bottom: 0.58, header: 0.25, footer: 0.25 },
    },
  });

  const { columns, timezone } = result;
  const lastColumn = columns.length;
  const hasTotals = Object.keys(result.totals).length > 0;
  const totals = hasTotals
    ? columns.map((column, index) => {
        const total = result.totals[column.key];
        return total === undefined ? (index === 0 ? 'Total' : '') : formatByType(total, column.format, timezone);
      })
    : [];

  // The letterhead, one line a row. Nothing here is merged: a merged cell cannot grow to fit
  // its text, while a plain one lets a long line run on across the empty cells beside it.
  let rowNumber = 1;
  const write = (text: string, font: Partial<ExcelJS.Font>) => {
    const cell = sheet.getCell(rowNumber, 1);
    cell.value = text;
    cell.font = font;
    rowNumber += 1;
  };

  const logoHeight = addLogo(workbook, sheet, shop.logo);
  if (logoHeight > 0) {
    sheet.getRow(rowNumber).height = logoHeight;
    rowNumber += 1;
  }
  write(shop.name, { bold: true, size: 14, color: { argb: NAVY } });
  const contact = [shop.address, shop.phones.join('  ·  ')].filter(Boolean).join('   ·   ');
  if (contact) write(contact, { size: 9, color: { argb: GREY } });
  write(result.title, { bold: true, size: 12, color: { argb: NAVY } });
  write(result.description, { size: 10, color: { argb: GREY } });
  write(
    [
      `Period: ${result.rangeLabel}`,
      `Currency: ${result.currency}`,
      `Generated ${formatDateTime(result.generatedAt, timezone)}`,
      ...(result.truncated ? [`Truncated to ${result.rows.length} rows — totals cover the rows shown only.`] : []),
    ].join('    '),
    { size: 9, color: { argb: GREY } },
  );

  const headingRow = rowNumber;
  const widths = widthsFor(result, totals);
  const header = sheet.getRow(headingRow);
  columns.forEach((column, index) => {
    const cell = header.getCell(index + 1);
    cell.value = column.header;
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    cell.alignment = {
      vertical: 'middle',
      horizontal: RIGHT_ALIGNED.has(column.format) ? 'right' : 'left',
      wrapText: true,
    };
    sheet.getColumn(index + 1).width = widths[index];
  });
  header.height = 20;
  header.commit();

  result.rows.forEach((row, rowIndex) => {
    const sheetRow = sheet.getRow(headingRow + 1 + rowIndex);
    columns.forEach((column, index) => {
      const cell = sheetRow.getCell(index + 1);
      cell.value = cellValue(row[column.key], column, timezone);
      const numberFormat = NUMBER_FORMATS[column.format];
      if (numberFormat) cell.numFmt = numberFormat;
      cell.alignment = alignment(column, String(row[column.key] ?? ''));
    });
    sheetRow.commit();
  });

  if (hasTotals) {
    const totalsRow = sheet.getRow(headingRow + 1 + result.rows.length);
    columns.forEach((column, index) => {
      const cell = totalsRow.getCell(index + 1);
      const total = result.totals[column.key];
      if (total === undefined) {
        if (index === 0) cell.value = 'Total';
      } else {
        cell.value = cellValue(total, column, timezone);
        const numberFormat = NUMBER_FORMATS[column.format];
        if (numberFormat) cell.numFmt = numberFormat;
      }
      cell.font = { bold: true, color: { argb: NAVY } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND } };
      cell.alignment = { horizontal: total === undefined || !RIGHT_ALIGNED.has(column.format) ? 'left' : 'right' };
    });
    totalsRow.commit();
  }

  // The panes freeze beneath the column headings, so they stay in view while the rows scroll,
  // and the headings, not the whole letterhead, repeat at the top of every printed page.
  sheet.views = [{ state: 'frozen', ySplit: headingRow, xSplit: 0 }];
  sheet.pageSetup.printTitlesRow = `${headingRow}:${headingRow}`;

  if (result.rows.length > 0) {
    sheet.autoFilter = {
      from: { row: headingRow, column: 1 },
      to: { row: headingRow + result.rows.length, column: lastColumn },
    };
  }

  // `writeBuffer` resolves to an ArrayBuffer-like value; Node's Buffer wrapper is
  // what the response layer expects.
  const written = await workbook.xlsx.writeBuffer();
  return Buffer.from(written as ArrayBuffer);
}
