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
