import ExcelJS from 'exceljs';
import { APP_NAME } from '../../config/brand.js';
import { prisma } from '../../config/prisma.js';
import { IMPORT_COLUMNS, IMPORT_MAX_FILE_BYTES, IMPORT_MAX_ROWS, SAMPLE_SKU_PREFIX } from './product-import.columns.js';
import type { ImportColumn, ImportColumnKey } from './product-import.columns.js';
import { preferredBaseUnit } from '../units/unit.service.js';

/**
 * What the importer tells the person before they choose a file: the columns it
 * accepts, and a template to fill in.
 *
 * The template is built from the same column list the importer reads, and its
 * example rows use a category and units that really exist in this shop's Settings,
 * so an example row would import cleanly if only its SKU were changed — which is
 * exactly what the importer refuses to let it do (`SAMPLE-` codes are rejected),
 * so a forgotten example row can never become a product.
 */

export interface ImportSpec {
  fileTypes: string[];
  maxRows: number;
  maxFileMegabytes: number;
  columns: Pick<ImportColumn, 'key' | 'heading' | 'required' | 'summary' | 'example' | 'aliases' | 'group'>[];
  /** Active categories and units in Settings, spelled as the file must spell them. */
  categories: string[];
  units: string[];
}

async function activeNames(): Promise<{ categories: string[]; units: string[] }> {
  const [categories, units] = await Promise.all([
    prisma.category.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { name: true } }),
    prisma.unit.findMany({ where: { active: true }, orderBy: { name: 'asc' }, select: { name: true } }),
  ]);
  return { categories: categories.map((row) => row.name), units: units.map((row) => row.name) };
}

export async function getImportSpec(): Promise<ImportSpec> {
  const names = await activeNames();
  return {
    fileTypes: ['.xlsx', '.csv'],
    maxRows: IMPORT_MAX_ROWS,
    maxFileMegabytes: IMPORT_MAX_FILE_BYTES / (1024 * 1024),
    columns: IMPORT_COLUMNS.map(({ key, heading, required, summary, example, aliases, group }) => ({
      key,
      heading,
      required,
      summary,
      example,
      aliases,
      group,
    })),
    ...names,
  };
}

type SampleRow = Partial<Record<ImportColumnKey, string | number>>;

function sampleRows(names: { categories: string[]; units: string[] }): SampleRow[] {
  const category = names.categories[0] ?? 'Grains';
  // The names given are the units switched on.
  const base = preferredBaseUnit(names.units.map((name) => ({ name, active: true })))?.name ?? 'pcs';
  const pack = names.units.find((unit) => unit !== base) ?? 'ctn';
  return [
    {
      name: 'Sample - Basmati Rice 5kg',
      sku: `${SAMPLE_SKU_PREFIX}RICE-5KG`,
      category,
      unit: base,
      purchasePrice: 900,
      sellingPrice: 1100,
      wholesalePrice: 1050,
      barcode: '6291041500213',
      minimumStock: 10,
      openingStock: 120,
      description: 'Long grain, aged 2 years',
      active: 'Yes',
      packUnit: pack,
      packQuantity: 10,
      packPrice: 10800,
      packBarcode: '6291041500220',
    },
    {
      name: 'Sample - Cooking Oil 1L',
      sku: `${SAMPLE_SKU_PREFIX}OIL-1L`,
      category,
      unit: base,
      purchasePrice: 520,
      sellingPrice: 590,
      openingStock: 48,
    },
  ];
}

/** Written first so Excel reads a CSV as UTF-8 and shows names in any script as they were typed. */
const BYTE_ORDER_MARK = String.fromCharCode(0xfeff);

const NAVY = 'FF131624';
const OPTIONAL = 'FF4B5563';

export async function buildImportTemplate(format: 'xlsx' | 'csv'): Promise<Buffer> {
  const names = await activeNames();
  const rows = sampleRows(names);

  if (format === 'csv') {
    const quote = (value: string | number | undefined) => {
      const text = value === undefined ? '' : String(value);
      return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
    };
    const lines = [
      IMPORT_COLUMNS.map((column) => column.heading).join(','),
      ...rows.map((row) => IMPORT_COLUMNS.map((column) => quote(row[column.key])).join(',')),
    ];
    return Buffer.from(`${BYTE_ORDER_MARK}${lines.join('\r\n')}\r\n`, 'utf8');
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = APP_NAME;

  const sheet = workbook.addWorksheet('Products', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = IMPORT_COLUMNS.map((column) => ({
    header: column.heading,
    key: column.key,
    width: Math.max(14, column.heading.length + 4, column.key === 'name' || column.key === 'description' ? 28 : 0),
  }));
  const header = sheet.getRow(1);
  header.height = 22;
  IMPORT_COLUMNS.forEach((column, index) => {
    const cell = header.getCell(index + 1);
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: column.required ? NAVY : OPTIONAL } };
    cell.alignment = { vertical: 'middle' };
    // Hovering a heading in Excel says what goes under it.
    cell.note = `${column.required ? 'Required. ' : 'Optional. '}${column.summary}`;
  });
  for (const row of rows) sheet.addRow(row);

  // Codes are text: left as numbers, Excel drops leading zeros and turns a long
  // barcode into 6.29E+12.
  for (const key of ['sku', 'barcode', 'packBarcode'] as const) {
    sheet.getColumn(key).numFmt = '@';
  }
  // The text format only applies to cells typed after it, so the samples are set too.
  for (const row of rows.keys()) {
    for (const key of ['sku', 'barcode', 'packBarcode'] as const) {
      const cell = sheet.getRow(row + 2).getCell(key);
      if (cell.value !== null && cell.value !== undefined) cell.value = String(cell.value);
    }
  }

  const guide = workbook.addWorksheet('How to fill in');
  guide.columns = [
    { header: 'Column', width: 20 },
    { header: 'Required?', width: 12 },
    { header: 'What to enter', width: 90 },
    { header: 'Example', width: 28 },
  ];
  guide.getRow(1).font = { bold: true };
  for (const column of IMPORT_COLUMNS) {
    guide.addRow([column.heading, column.required ? 'Yes' : 'No', column.summary, column.example]);
  }
  guide.addRow([]);
  guide.addRow([
    'Rules',
    '',
    `The first row of the Products sheet must hold the column headings. One product per row. At most ${IMPORT_MAX_ROWS} products per file. Delete the two Sample rows before importing.`,
  ]);
  guide.eachRow((row) => {
    row.alignment = { vertical: 'top', wrapText: true };
  });

  const lists = workbook.addWorksheet('Your categories and units');
  lists.columns = [
    { header: 'Categories', width: 30 },
    { header: 'Units', width: 20 },
  ];
  lists.getRow(1).font = { bold: true };
  const length = Math.max(names.categories.length, names.units.length);
  for (let index = 0; index < length; index += 1) {
    lists.addRow([names.categories[index] ?? '', names.units[index] ?? '']);
  }

  const bytes = await workbook.xlsx.writeBuffer();
  return Buffer.from(bytes);
}
