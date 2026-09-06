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
}

export interface RecoveryChallan {
  business: { name: string; address: string | null; phones: string[]; currency: string; timezone: string };
  area: { id: string; name: string; routeDay: RouteDay; notes: string | null };
  /**
   * The order booker who currently works this round, or null when nobody is
   * assigned. Null hides the field — the sheet never prints a placeholder.
   */
  orderBookerName: string | null;
  lines: RecoveryChallanLine[];
  totalOutstanding: string;
  customerCount: number;
  generatedAt: string;
  filename: string;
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

export const recoveryChallanQueryKey = (areaId: string) => ['recovery', 'challan', areaId] as const;
export const recoveryChallanPdfQueryKey = (areaId: string) => ['recovery', 'challan', 'pdf', areaId] as const;

export const fetchRecoveryChallan = (areaId: string, signal?: AbortSignal) =>
  apiRequest<RecoveryChallan>('/recovery/challan', { signal, query: { areaId } });

/**
 * The printable challan as bytes, for the in-app preview.
 *
 * The server renders the sheet; the browser only holds the file long enough to
 * show it, print it, or save it.
 */
export const fetchRecoveryChallanPdf = (areaId: string, signal?: AbortSignal): Promise<FileResponse> =>
  apiFile('/recovery/challan/pdf', { signal, query: { areaId } });

/** The challan PDF's URL, for a plain link. `download` asks for an attachment. */
export function recoveryChallanPdfUrl(areaId: string, options: { download?: boolean } = {}): string {
  const base = import.meta.env.VITE_API_BASE_URL ?? '/api';
  const params = new URLSearchParams({ areaId });
  if (options.download) params.set('download', 'true');
  return `${base}/recovery/challan/pdf?${params.toString()}`;
}
