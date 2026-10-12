import { apiFile, apiList, apiRequest } from '@/lib/api';
import type { FileResponse, Paginated } from '@/lib/api';

/**
 * Recovery routes and the collector's challan.
 *
 * Every figure on the challan is computed by the server from the same ledger
 * the credits screen reads. Nothing here sums or subtracts anything.
 */

export const ROUTE_DAYS = [
  'MONDAY',
  'TUESDAY',
  'WEDNESDAY',
  'THURSDAY',
  'FRIDAY',
  'SATURDAY',
  'SUNDAY',
] as const;

export type RouteDay = (typeof ROUTE_DAYS)[number];

/** Title case for display; the wire value stays the enum. */
export const ROUTE_DAY_LABELS: Record<RouteDay, string> = {
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
  SATURDAY: 'Saturday',
  SUNDAY: 'Sunday',
};

export interface RecoveryArea {
  id: string;
  name: string;
  routeDay: RouteDay;
  notes: string | null;
  active: boolean;
  /** Customers assigned to this area — shown so an admin can judge impact. */
  customerCount: number;
  /** Who works this round, active users only, by name. Empty when unassigned. */
  bookers: { id: string; name: string }[];
  createdAt: string;
  updatedAt: string;
}

export interface RecoveryAreasQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  routeDay: RouteDay | 'all';
  page: number;
  pageSize: number;
}

export interface RecoveryAreaPayload {
  name: string;
  routeDay: RouteDay;
  notes: string | null;
  active: boolean;
}

export interface RecoveryChallanLine {
  index: number;
  customerId: string;
  name: string;
  address: string | null;
  phone: string | null;
  /** Outstanding balance; always greater than zero. */
  balance: string;
  /** ISO timestamp, or null when this customer has never paid. */
  lastPaymentAt: string | null;
  /**
   * ISO timestamp of the last posted sale, or null when none is on record.
   *
   * Optional on the wire: an API build from before this field existed omits it,
   * and the screen should read that as "nothing recorded" rather than crash.
   */
  lastSaleAt?: string | null;
}

/** One round: what a single collector is handed. */
export interface RecoveryChallanSheet {
  area: { id: string; name: string; routeDay: RouteDay; notes: string | null };
  /**
   * Everyone who works this round, in name order. Empty when nobody is assigned
   * or every assignee has been deactivated, and then the sheet prints no such
   * field rather than a placeholder.
   *
   * A list because a round is shared: a street split between two bookers is one
   * area with both of them on it.
   */
  orderBookerNames: string[];
  lines: RecoveryChallanLine[];
  totalOutstanding: string;
  customerCount: number;
}

/**
 * A challan covers any number of rounds — one, a day's worth, or the week.
 * Each stays a separate sheet with its own totals, because each is handed to a
 * different person.
 */
export interface RecoveryChallan {
  business: { name: string; address: string | null; phones: string[]; currency: string; timezone: string };
  sheets: RecoveryChallanSheet[];
  /** Across every sheet. */
  totalOutstanding: string;
  customerCount: number;
  generatedAt: string;
  filename: string;
}

/**
 * Which rounds to put in the challan. Every filter narrows, and every one is
 * optional, so an empty selection means every active round rather than none.
 */
export interface RecoveryChallanSelection {
  routeDays: RouteDay[];
  areaIds: string[];
  /** One booker's rounds, whatever day they fall on. */
  orderBookerId: string | null;
}

// --- Areas ------------------------------------------------------------------

export const recoveryAreasQueryKey = (query?: Partial<RecoveryAreasQuery>) => ['recovery-areas', query ?? {}] as const;

/** Options for a picker: active areas only, in one page. */
export const activeRecoveryAreasQueryKey = ['recovery-areas', 'options'] as const;

export const fetchRecoveryAreas = (query: RecoveryAreasQuery, signal?: AbortSignal): Promise<Paginated<RecoveryArea>> =>
  apiList<RecoveryArea>('/recovery-areas', { signal, query: { ...query } });

export async function fetchActiveRecoveryAreas(signal?: AbortSignal): Promise<RecoveryArea[]> {
  const result = await apiList<RecoveryArea>('/recovery-areas', {
    signal,
    query: { status: 'active', pageSize: 100 },
  });
  return result.data;
}

export const createRecoveryArea = (payload: RecoveryAreaPayload) =>
  apiRequest<RecoveryArea>('/recovery-areas', { method: 'POST', body: payload });

export const updateRecoveryArea = (id: string, payload: Partial<RecoveryAreaPayload>) =>
  apiRequest<RecoveryArea>(`/recovery-areas/${id}`, { method: 'PATCH', body: payload });

// --- Challan ----------------------------------------------------------------

/**
 * The selection as query parameters.
 *
 * Comma-joined rather than repeated, so the string is short enough to read in a
 * network log and short enough for a browser address bar with a week of rounds
 * in it. The API accepts either form.
 */
export function challanParams(selection: RecoveryChallanSelection): Record<string, string> {
  return {
    ...(selection.routeDays.length > 0 ? { routeDays: selection.routeDays.join(',') } : {}),
    ...(selection.areaIds.length > 0 ? { areaIds: selection.areaIds.join(',') } : {}),
    ...(selection.orderBookerId ? { orderBookerId: selection.orderBookerId } : {}),
  };
}

export const recoveryChallanQueryKey = (selection: RecoveryChallanSelection) =>
  [
    'recovery',
    'challan',
    selection.routeDays.join(','),
    selection.areaIds.join(','),
    selection.orderBookerId ?? '',
  ] as const;

export const recoveryChallanPdfQueryKey = (selection: RecoveryChallanSelection) =>
  [
    'recovery',
    'challan',
    'pdf',
    selection.routeDays.join(','),
    selection.areaIds.join(','),
    selection.orderBookerId ?? '',
  ] as const;

export const fetchRecoveryChallan = (selection: RecoveryChallanSelection, signal?: AbortSignal) =>
  apiRequest<RecoveryChallan>('/recovery/challan', { signal, query: challanParams(selection) });

/**
 * The printable challan as bytes, for the in-app preview.
 *
 * The server renders the sheets; the browser only holds the file long enough to
 * show it, print it, or save it.
 */
export const fetchRecoveryChallanPdf = (
  selection: RecoveryChallanSelection,
  signal?: AbortSignal,
): Promise<FileResponse> => apiFile('/recovery/challan/pdf', { signal, query: challanParams(selection) });

/** The challan PDF's URL, for a plain link. `download` asks for an attachment. */
export function recoveryChallanPdfUrl(
  selection: RecoveryChallanSelection,
  options: { download?: boolean } = {},
): string {
  const base = import.meta.env.VITE_API_BASE_URL ?? '/api';
  const params = new URLSearchParams(challanParams(selection));
  if (options.download) params.set('download', 'true');
  const query = params.toString();
  return `${base}/recovery/challan/pdf${query ? `?${query}` : ''}`;
}
