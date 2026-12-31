import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

/** What finalizing does: set cash in hand to the drawer, add to it, or only keep the count. */
export type CashCountUse = 'DRAWER' | 'EXTRA' | 'NONE';

export interface CountPayload {
  lines: { denomination: number; quantity: number }[];
  bankAmount: string;
}

export interface FinalizePayload extends CountPayload {
  use: CashCountUse;
  /** Cash in hand as shown when the person confirmed. The server refuses if it has moved. */
  expectedCash?: string;
  note: string | null;
}

export interface CashCountRecord extends CountPayload {
  id: string;
  status: 'DRAFT' | 'FINAL';
  use: CashCountUse | null;
  noteCount: number;
  cashTotal: string;
  grandTotal: string;
  /** Signed; null unless the whole drawer was counted. */
  difference: string | null;
  note: string | null;
  countedByName: string;
  at: string;
}

export const cashCountsKey = ['cash-counts'] as const;
export const cashNowKey = ['cash-counts', 'now'] as const;
export const cashCountListKey = (page: number) => ['cash-counts', 'list', page] as const;

export const fetchCashNow = (signal?: AbortSignal) => apiRequest<{ inHand: string }>('/cash-counts/now', { signal });

export const fetchCashCounts = (page: number, signal?: AbortSignal): Promise<Paginated<CashCountRecord>> =>
  apiList<CashCountRecord>('/cash-counts', { signal, query: { page, pageSize: 20 } });

export const saveCashCountDraft = (id: string, body: CountPayload) =>
  apiRequest<CashCountRecord>(`/cash-counts/${id}`, { method: 'PUT', body });

export const finalizeCashCount = (id: string, body: FinalizePayload) =>
  apiRequest<CashCountRecord>(`/cash-counts/${id}/finalize`, { method: 'POST', body });

export const deleteCashCountDraft = (id: string) => apiRequest<void>(`/cash-counts/${id}`, { method: 'DELETE' });
