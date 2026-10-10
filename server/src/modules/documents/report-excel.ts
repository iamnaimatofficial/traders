import ExcelJS from 'exceljs';
import type { ReportColumn, ReportResult } from '../reports/report.service.js';

/**
 * The report spreadsheet renderer.
 *
 * Reusable across every report, driven by the same column definitions the table
 * and the PDF use. Numeric columns are written as *numbers*, not strings: a
 * spreadsheet whose totals cannot be re-summed is a screenshot with extra steps.
 * Display precision is handled by a number format, so the cell holds the value
 * and the sheet decides how it reads.
 */

const NUMBER_FORMATS: Record<string, string> = {
  money: '#,##0.00',
  quantity: '#,##0.###',
  number: '#,##0',
  date: 'dd mmm yyyy',
  datetime: 'dd mmm yyyy hh:mm',
};

const NAVY = 'FF131624';
const BAND = 'FFF1F2F6';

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
): string | number | Date | null {
  if (raw === null || raw === undefined || raw === '') return null;

  if (column.format === 'money' || column.format === 'quantity' || column.format === 'number') {
    const numeric = Number(raw);
    return Number.isFinite(numeric) ? numeric : String(raw);
  }

  if (column.format === 'date' || column.format === 'datetime') {
    const date = new Date(String(raw));
    return Number.isNaN(date.getTime()) ? String(raw) : date;
  }

  return String(raw);
}

function widthFor(column: ReportColumn): number {
  switch (column.format) {
    case 'money':
      return 16;
    case 'quantity':
    case 'number':
      return 12;
    case 'datetime':
      return 20;
    case 'date':
      return 14;
    default:
      return 28;
  }
}

export async function renderReportExcel(result: ReportResult): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'Naimat Traders';
  workbook.created = result.generatedAt;

  // Excel refuses sheet names over 31 characters or containing []*?/\:
  const sheetName = result.title.replace(/[[\]*?/\\:]/g, ' ').slice(0, 31);
  const sheet = workbook.addWorksheet(sheetName, {
    views: [{ state: 'frozen', ySplit: 4 }],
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
      printTitlesRow: '1:4',
      margins: { left: 0.58, right: 0.58, top: 0.58, bottom: 0.58, header: 0.25, footer: 0.25 },
    },
  });

  const lastColumn = result.columns.length;

  // Rows 1–3 record what the figures are and which slice of data they cover, so
  // a file that leaves the app still says what it is.
  sheet.mergeCells(1, 1, 1, lastColumn);
  const titleCell = sheet.getCell(1, 1);
  titleCell.value = result.title;
  titleCell.font = { bold: true, size: 14, color: { argb: NAVY } };

  sheet.mergeCells(2, 1, 2, lastColumn);
  sheet.getCell(2, 1).value = result.description;
  sheet.getCell(2, 1).font = { size: 10, color: { argb: 'FF5A6072' } };

  sheet.mergeCells(3, 1, 3, lastColumn);
  const context = [
    `Period: ${result.rangeLabel}`,
    `Currency: ${result.currency}`,
    `Generated: ${result.generatedAt.toISOString()}`,
    ...(result.truncated ? [`Truncated to ${result.rows.length} rows — totals cover the rows shown only.`] : []),
  ].join('    ');
  sheet.getCell(3, 1).value = context;
  sheet.getCell(3, 1).font = { size: 9, color: { argb: 'FF5A6072' } };

  const headerRow = sheet.getRow(4);
  result.columns.forEach((column, index) => {
    const cell = headerRow.getCell(index + 1);
    cell.value = column.header;
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    cell.alignment = { vertical: 'middle', horizontal: column.format === 'text' ? 'left' : 'right' };
    sheet.getColumn(index + 1).width = widthFor(column);
  });
  headerRow.height = 20;
  headerRow.commit();

  result.rows.forEach((row, rowIndex) => {
    const sheetRow = sheet.getRow(5 + rowIndex);
    result.columns.forEach((column, index) => {
      const cell = sheetRow.getCell(index + 1);
      cell.value = cellValue(row[column.key], column);
      const numberFormat = NUMBER_FORMATS[column.format];
      if (numberFormat) cell.numFmt = numberFormat;
      cell.alignment = { horizontal: column.format === 'text' ? 'left' : 'right' };
    });
    sheetRow.commit();
  });

  if (Object.keys(result.totals).length > 0) {
    const totalsRow = sheet.getRow(5 + result.rows.length);
    result.columns.forEach((column, index) => {
      const cell = totalsRow.getCell(index + 1);
      const total = result.totals[column.key];
      if (total === undefined) {
        if (index === 0) cell.value = 'Total';
      } else {
        cell.value = cellValue(total, column);
        const numberFormat = NUMBER_FORMATS[column.format];
        if (numberFormat) cell.numFmt = numberFormat;
      }
      cell.font = { bold: true, color: { argb: NAVY } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND } };
      cell.alignment = { horizontal: column.format === 'text' ? 'left' : 'right' };
    });
    totalsRow.commit();
  }

  if (result.rows.length > 0) {
    sheet.autoFilter = {
      from: { row: 4, column: 1 },
      to: { row: 4 + result.rows.length, column: lastColumn },
    };
  }

  // `writeBuffer` resolves to an ArrayBuffer-like value; Node's Buffer wrapper is
  // what the response layer expects.
  const written = await workbook.xlsx.writeBuffer();
  return Buffer.from(written as ArrayBuffer);
}
