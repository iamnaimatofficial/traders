import ExcelJS from 'exceljs';
import { unprocessable } from '../../utils/app-error.js';
import { HEADING_OF, IMPORT_COLUMNS, IMPORT_MAX_ROWS, columnForHeading } from './product-import.columns.js';
import type { ImportColumnKey } from './product-import.columns.js';

/**
 * Reads an uploaded product file — Excel (.xlsx) or CSV — into rows of text.
 *
 * Everything leaves here as a trimmed string keyed by the column it belongs to,
 * whatever the file said: a spreadsheet hands back numbers, dates and formula
 * results, and a CSV hands back nothing but text, and the importer should not
 * have to care which it was given. Deciding what a value *means* is the
 * importer's job; this only says what the cell contained and where.
 *
 * Row numbers are the spreadsheet's own, so "row 14" in a message is row 14 on
 * the person's screen.
 */

export type ImportCells = Partial<Record<ImportColumnKey, string>>;

export interface ImportRow {
  /** The row number as the spreadsheet shows it. */
  row: number;
  cells: ImportCells;
}

export interface ParsedImport {
  rows: ImportRow[];
  /** Headings in the file that are not one of the importer's columns; they are ignored. */
  ignoredHeadings: string[];
  /** Which of the importer's columns the file has. */
  present: ImportColumnKey[];
}

const REQUIRED_FOR_NEW = IMPORT_COLUMNS.filter((column) => column.required).map((column) => column.key);

/**
 * The columns a file must have.
 *
 * Adding products needs every required column. Updating needs only the SKU, which
 * says which product, plus whichever columns the person wants to change — a price
 * list should not have to carry names and categories it is not changing. A row
 * that turns out to be a new product in an update file is then refused by the
 * row checks, with the missing field named.
 */
function requiredColumns(mode: 'skip' | 'update'): ImportColumnKey[] {
  return mode === 'update' ? ['sku'] : REQUIRED_FOR_NEW;
}

/** Plain text for whatever a spreadsheet cell holds. */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : '';
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE';
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    const object = value as Record<string, unknown>;
    // A formula: what it shows, not the formula itself.
    if ('result' in object) return cellText(object.result);
    if ('richText' in object && Array.isArray(object.richText)) {
      return object.richText
        .map((part) => cellText((part as { text?: unknown }).text))
        .join('')
        .trim();
    }
    if ('text' in object) return cellText(object.text);
  }
  return '';
}

/**
 * Splits CSV text into rows of cells.
 *
 * Handles quoted cells (commas, quotes and line breaks inside them) and picks the
 * separator itself — a comma, a semicolon or a tab — because Excel in many
 * regions saves "CSV" with semicolons, and a file that looks right on screen
 * should not be refused for a character nobody can see.
 */
export function parseCsv(text: string): string[][] {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;

  // The separator is the one that appears most in the first line, outside quotes.
  const counts = new Map<string, number>([
    [',', 0],
    [';', 0],
    ['\t', 0],
  ]);
  let quoted = false;
  for (const char of source) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && (char === '\n' || char === '\r')) break;
    else if (!quoted && counts.has(char)) counts.set(char, (counts.get(char) ?? 0) + 1);
  }
  const separator = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? ',';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  quoted = false;

  const endCell = () => {
    row.push(cell.trim());
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] as string;
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
    } else if (char === '"' && cell === '') {
      quoted = true;
    } else if (char === separator) {
      endCell();
    } else if (char === '\n' || char === '\r') {
      if (char === '\r' && source[index + 1] === '\n') index += 1;
      endRow();
    } else {
      cell += char;
    }
  }
  if (cell !== '' || row.length > 0) endRow();
  return rows;
}

async function sheetRows(file: { buffer: Buffer; originalname: string }): Promise<string[][]> {
  const { buffer } = file;

  // The old binary Excel format has a signature of its own; say what to do about it.
  if (buffer.length >= 4 && buffer.readUInt32BE(0) === 0xd0cf11e0) {
    throw unprocessable('This is an old Excel file (.xls). Open it in Excel and use Save As → Excel Workbook (.xlsx), or save it as CSV.', {
      fieldErrors: { file: ['Save the file as .xlsx or .csv.'] },
    });
  }

  // .xlsx is a zip archive.
  if (buffer.length >= 2 && buffer[0] === 0x50 && buffer[1] === 0x4b) {
    const workbook = new ExcelJS.Workbook();
    try {
      // exceljs types this parameter as its own `Buffer`, which is older than Node's.
      await workbook.xlsx.load(buffer as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    } catch {
      throw unprocessable('That file could not be read as an Excel workbook. It may be damaged, or password-protected.', {
        fieldErrors: { file: ['The workbook could not be opened.'] },
      });
    }
    const sheet = workbook.worksheets.find((candidate) => candidate.actualRowCount > 0) ?? workbook.worksheets[0];
    if (!sheet) return [];

    const rows: string[][] = [];
    sheet.eachRow({ includeEmpty: true }, (excelRow, rowNumber) => {
      const cells: string[] = [];
      for (let column = 1; column <= sheet.columnCount; column += 1) {
        cells.push(cellText(excelRow.getCell(column).value));
      }
      // Keep spreadsheet row numbers: a gap is an empty row, not a missing one.
      while (rows.length < rowNumber - 1) rows.push([]);
      rows.push(cells);
    });
    return rows;
  }

  if (/\.xlsx$/i.test(file.originalname)) {
    throw unprocessable('That file is named .xlsx but is not an Excel workbook. Open it in Excel and save it again.', {
      fieldErrors: { file: ['This is not a real .xlsx file.'] },
    });
  }

  return parseCsv(buffer.toString('utf8'));
}

export async function readImportFile(
  file: { buffer: Buffer; originalname: string },
  mode: 'skip' | 'update' = 'skip',
): Promise<ParsedImport> {
  const grid = await sheetRows(file);

  const headerIndex = grid.findIndex((cells) => cells.some((cell) => cell !== ''));
  if (headerIndex === -1) {
    throw unprocessable('The file is empty. The first row must hold the column headings, with one product on each row below.', {
      fieldErrors: { file: ['The file has no rows.'] },
    });
  }

  const header = grid[headerIndex] as string[];
  const columnOf = new Map<ImportColumnKey, number>();
  const ignoredHeadings: string[] = [];

  for (const [index, heading] of header.entries()) {
    if (heading === '') continue;
    const key = columnForHeading(heading);
    if (!key) {
      ignoredHeadings.push(heading);
    } else if (columnOf.has(key)) {
      throw unprocessable(`The column "${HEADING_OF[key]}" appears more than once in the first row.`, {
        fieldErrors: { file: [`Two columns both mean "${HEADING_OF[key]}". Delete one.`] },
      });
    } else {
      columnOf.set(key, index);
    }
  }

  const missing = requiredColumns(mode).filter((key) => !columnOf.has(key));
  if (missing.length > 0) {
    const names = missing.map((key) => HEADING_OF[key]).join(', ');
    throw unprocessable(`The file is missing the ${missing.length === 1 ? 'column' : 'columns'}: ${names}. The first row must hold the column headings.`, {
      fieldErrors: { file: [`Add ${missing.length === 1 ? 'a column' : 'columns'} headed ${names}.`] },
    });
  }

  const rows: ImportRow[] = [];
  for (let index = headerIndex + 1; index < grid.length; index += 1) {
    const source = grid[index] as string[];
    const cells: ImportCells = {};
    for (const [key, position] of columnOf) {
      const text = source[position] ?? '';
      if (text !== '') cells[key] = text;
    }
    if (Object.keys(cells).length === 0) continue;
    rows.push({ row: index + 1, cells });
  }

  if (rows.length === 0) {
    throw unprocessable('The file has column headings but no products. Add one product on each row below the headings.', {
      fieldErrors: { file: ['There are no products below the headings.'] },
    });
  }
  if (rows.length > IMPORT_MAX_ROWS) {
    throw unprocessable(`The file has ${rows.length} products; the most that can be imported at once is ${IMPORT_MAX_ROWS}. Split it into smaller files.`, {
      fieldErrors: { file: [`At most ${IMPORT_MAX_ROWS} products per file.`] },
    });
  }

  return { rows, ignoredHeadings, present: [...columnOf.keys()] };
}
