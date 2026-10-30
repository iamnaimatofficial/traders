import { apiRequest } from '@/lib/api';

/**
 * Product import — what the server tells the screen, and what the screen sends it.
 *
 * The list of columns is fetched rather than written here: the importer, the
 * template file and this screen's instructions are all built from one list on the
 * server, so they cannot drift apart.
 */

export interface ImportColumn {
  key: string;
  heading: string;
  required: boolean;
  summary: string;
  example: string;
  /** Other headings the importer treats as this column. */
  aliases: string[];
  group: 'product' | 'stock' | 'pack';
}

export interface ImportSpec {
  fileTypes: string[];
  maxRows: number;
  maxFileMegabytes: number;
  columns: ImportColumn[];
  /** Active categories and units in Settings; a file must spell them the same way. */
  categories: string[];
  units: string[];
}

export type ImportMode = 'skip' | 'update';

export interface ImportOptions {
  mode: ImportMode;
  createMissing: boolean;
}

export interface ImportIssue {
  /** The spreadsheet row; 0 for a problem with the file as a whole. */
  row: number;
  column: string | null;
  message: string;
}

export interface ImportPreviewRow {
  row: number;
  action: 'create' | 'update' | 'skip' | 'error';
  sku: string;
  name: string;
  category: string;
  unit: string;
  purchasePrice: string;
  sellingPrice: string;
  openingStock: string;
}

export interface ImportReport {
  dryRun: boolean;
  imported: boolean;
  summary: {
    rows: number;
    create: number;
    update: number;
    skip: number;
    withErrors: number;
    openingStockProducts: number;
    newCategories: string[];
    newUnits: string[];
  };
  issues: ImportIssue[];
  issueCount: number;
  warnings: string[];
  ignoredColumns: string[];
  preview: ImportPreviewRow[];
}

export const importSpecQueryKey = ['products', 'import', 'spec'] as const;

export const fetchImportSpec = (signal?: AbortSignal) => apiRequest<ImportSpec>('/products/import/spec', { signal });

/** Sends the file. With `dryRun` the server only checks it. */
export function sendProductImport(file: File, options: ImportOptions & { dryRun: boolean }, signal?: AbortSignal) {
  const form = new FormData();
  form.set('mode', options.mode);
  form.set('createMissing', String(options.createMissing));
  form.set('dryRun', String(options.dryRun));
  // The file goes last: a server reading the form as a stream has seen the options by then.
  form.set('file', file, file.name);
  return apiRequest<ImportReport>('/products/import', { method: 'POST', body: form, signal });
}
