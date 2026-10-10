import { apiRequest } from '@/lib/api';

/**
 * Reports API.
 *
 * The server owns every figure and every column definition; the browser asks for
 * a named report and renders what comes back. Nothing here recomputes a total or
 * decides what a report contains — the plan requires that a report screen never
 * reconstructs source-of-truth financial data, and the simplest way to honour
 * that is for the client to have no idea how any of it is derived.
 */

/**
 * Mirrors REPORT_KEYS on the server.
 *
 * The picker is built from the catalogue the API returns, so a key missing here
 * still appears on screen — which is how this list fell behind by two without
 * anything breaking. It is worth keeping in step anyway: it is what makes a
 * typo in a deep link a compile error rather than a 422 at runtime.
 */
export const REPORT_KEYS = [
  'sales-daily',
  'sales-monthly',
  'sales-by-customer',
  'sales-by-product',
  'order-booker-performance',
  'stock-current',
  'stock-low',
  'stock-movement',
  'purchases',
  'credit-customers',
  'credit-suppliers',
  'profit',
  'expenses',
  'profit-summary',
  'cash-book',
  'cash-daily',
] as const;

export type ReportKey = (typeof REPORT_KEYS)[number];

export type ColumnFormat = 'text' | 'money' | 'quantity' | 'number' | 'date' | 'datetime';

/** Which controls a given report actually honours. */
export type ReportFilter = 'dateRange' | 'search' | 'customer' | 'supplier' | 'product' | 'category';

export interface ReportColumn {
  key: string;
  header: string;
  format: ColumnFormat;
  total?: boolean;
  /**
   * Which way money moved, on a column that holds one side of a flow.
   *
   * Declared by the cash sheets only. The table marks the two apart with a
   * glyph as well as a colour, so the distinction survives a monochrome print
   * and a reader who cannot tell red from green.
   */
  direction?: 'in' | 'out';
}

export interface ReportRow {
  [key: string]: string | number | null;
}

export interface ReportResult {
  key: ReportKey;
  title: string;
  description: string;
  filters: ReportFilter[];
  columns: ReportColumn[];
  rows: ReportRow[];
  totals: Record<string, string>;
  /**
   * Whether the row order is part of what the report means.
   *
   * Declared by a sheet that reads down the page — a day book whose every row
   * carries the balance after it, a statement whose lines run in sequence. The
   * table offers no column sorting on those: re-ordering one leaves every
   * figure correct and the sheet unreadable.
   */
  ordered?: boolean;
  rangeLabel: string;
  currency: string;
  timezone: string;
  generatedAt: string;
  /** True when the row ceiling was reached, so the totals cover only what is shown. */
  truncated: boolean;
}

export interface ReportCatalogueEntry {
  key: ReportKey;
  title: string;
  description: string;
  group: string;
}

export interface ReportQuery {
  dateFrom?: string;
  dateTo?: string;
  search?: string;
  customerId?: string;
  supplierId?: string;
  productId?: string;
  categoryId?: string;
  /**
   * Narrowings the two outstanding reports accept. They are not filters the
   * Reports screen offers — no report declares them — so they appear only when
   * the Credits screen exports the list it is showing, which is what keeps that
   * export from returning a wider set of rows than the table above it.
   */
  balance?: 'nonzero' | 'owing' | 'settled' | 'advance' | 'all';
  partyStatus?: 'all' | 'active' | 'inactive';
}

export const reportCatalogueQueryKey = ['reports', 'catalogue'] as const;

export const reportQueryKey = (key: ReportKey, query: ReportQuery) => ['reports', key, query] as const;

export function fetchReportCatalogue(signal?: AbortSignal): Promise<ReportCatalogueEntry[]> {
  return apiRequest<ReportCatalogueEntry[]>('/reports', { signal });
}

export function fetchReport(key: ReportKey, query: ReportQuery, signal?: AbortSignal): Promise<ReportResult> {
  return apiRequest<ReportResult>(`/reports/${key}`, { query: { ...query }, signal });
}

/**
 * The URL an export downloads from.
 *
 * A plain URL rather than a fetch-and-blob dance: the request carries the
 * session cookie, the server sets `Content-Disposition`, and the browser handles
 * the save. Building the file in memory here would add nothing except a way for
 * a large report to fail silently.
 */
export function exportUrl(
  key: ReportKey,
  query: ReportQuery,
  format: 'pdf' | 'xlsx',
  /** `inline` previews the PDF for printing instead of saving it. */
  options: { inline?: boolean } = {},
): string {
  const base = import.meta.env.VITE_API_BASE_URL ?? '/api';
  const params = new URLSearchParams({ format });
  for (const [name, value] of Object.entries(query)) {
    if (value) params.set(name, value);
  }
  if (options.inline) params.set('inline', 'true');
  return `${base}/reports/${key}/export?${params.toString()}`;
}
