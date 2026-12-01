import ExcelJS from 'exceljs';

/**
 * Reads a generated workbook back.
 *
 * The cast exists because ExcelJS declares `load` against its own bundled
 * `Buffer` interface, which no longer structurally matches the one shipped with
 * current `@types/node`. Both are Node buffers at runtime — this is a typings
 * mismatch, not a value mismatch — so it is resolved once here rather than at
 * every call site.
 */
export async function loadWorkbook(bytes: Buffer): Promise<ExcelJS.Workbook> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  return workbook;
}

/** The first sheet of a generated workbook — every report writes exactly one. */
export async function loadSheet(bytes: Buffer): Promise<ExcelJS.Worksheet> {
  const [sheet] = (await loadWorkbook(bytes)).worksheets;
  if (!sheet) throw new Error('The generated workbook has no sheets.');
  return sheet;
}

/**
 * The row a report sheet's column headings are on: the panes are frozen beneath it. Found
 * rather than fixed, since the letterhead above it is taller with a logo than without.
 */
export function headingRow(sheet: ExcelJS.Worksheet): number {
  const row = Number((sheet.views[0] as { ySplit?: number } | undefined)?.ySplit);
  if (!Number.isInteger(row) || row < 1) throw new Error('The sheet has no frozen heading row.');
  return row;
}

/** Everything a report sheet says above its column headings, one row a line. */
export function textAbove(sheet: ExcelJS.Worksheet): string {
  return Array.from({ length: headingRow(sheet) - 1 }, (_, index) => String(sheet.getRow(index + 1).getCell(1).value ?? '')).join('\n');
}
