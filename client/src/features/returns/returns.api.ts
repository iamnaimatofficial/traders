import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { apiFile, apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';
import { customerQueriesExceptPicker } from '@/features/invoices/customer-options';

/** Goods customers bring back. Money and quantities are decimal strings, as everywhere. */

export type ReturnReason = 'DAMAGED' | 'EXPIRED' | 'WRONG_ITEM' | 'DID_NOT_SELL' | 'CHANGED_MIND' | 'OTHER';

/** In the order the number keys pick them. What is spoiled starts as a loss. */
export const RETURN_REASONS: { value: ReturnReason; label: string; spoiled: boolean }[] = [
  { value: 'DAMAGED', label: 'Damaged', spoiled: true },
  { value: 'EXPIRED', label: 'Expired', spoiled: true },
  { value: 'WRONG_ITEM', label: 'Wrong item', spoiled: false },
  { value: 'DID_NOT_SELL', label: 'Did not sell', spoiled: false },
  { value: 'CHANGED_MIND', label: 'Changed mind', spoiled: false },
  { value: 'OTHER', label: 'Other', spoiled: false },
];

export const reasonLabel = (reason: ReturnReason): string =>
  RETURN_REASONS.find((entry) => entry.value === reason)?.label ?? reason;

export interface SalesReturnItem {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  unitName: string;
  conversion: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
  reason: ReturnReason;
  /** True when it went back on the shelf; false when it was written off. */
  restocked: boolean;
  invoiceId: string | null;
  invoiceNumber: string | null;
}

export interface SalesReturn {
  id: string;
  returnNumber: string;
  date: string;
  status: 'POSTED' | 'CANCELLED';
  customerId: string;
  customerCode: string;
  customerName: string;
  customerPhone: string | null;
  total: string;
  cashPaid: string;
  offBalance: string;
  previousBalance: string;
  newBalance: string;
  notes: string | null;
  cancelReason: string | null;
  createdByName: string;
  items: SalesReturnItem[];
}

export interface ReturnStats {
  total: string;
  count: number;
  /** Sold in the same period. */
  sales: string;
  restocked: string;
  /** Left out for someone who may not see costs. */
  lostAtCost?: string;
  cashPaid: string;
  offBalance: string;
  byReason: { reason: ReturnReason; amount: string }[];
  byProduct: { productId: string; name: string; amount: string }[];
}

/** What a customer bought of one product before. Quantities are in the base unit. */
export interface Purchase {
  productId: string;
  bought: string;
  returned: string;
  invoiceNumber: string;
  date: string;
  /** What they last paid for one, by unit id. */
  prices: Record<string, string>;
  /** What one base unit cost the shop. Left out for someone who may not see costs. */
  cost?: string;
}

export interface CustomerPurchases {
  balance: string;
  cashInHand: string;
  products: Purchase[];
}

export interface ReturnableBillSummary {
  id: string;
  invoiceNumber: string;
  date: string;
  customerId: string;
  customerName: string;
  total: string;
  products: string[];
  /** False once everything on it has come back. */
  returnable: boolean;
}

export interface ReturnableBillItem {
  invoiceItemId: string;
  productId: string;
  productName: string;
  sku: string;
  unitName: string;
  conversion: string;
  sold: string;
  left: string;
  /** What was paid for what is left: returning all of it gives back exactly this. */
  leftAmount: string;
  units: { unitId: string; name: string; conversion: string; price: string }[];
  cost?: string;
}

export interface ReturnableBill {
  id: string;
  invoiceNumber: string;
  date: string;
  customerId: string;
  customerName: string;
  items: ReturnableBillItem[];
}

export interface CreateReturnPayload {
  customerId: string;
  items: {
    productId: string;
    unitId: string;
    quantity: string;
    /** Only when it is not the price the server works out itself. */
    unitPrice?: string;
    invoiceItemId?: string;
    reason: ReturnReason;
    restock: boolean;
  }[];
  cashPaid: string;
  total: string;
  notes: string | null;
  clientRequestId: string;
}

export interface ReturnsQuery {
  search: string;
  reason: ReturnReason | 'all';
  page: number;
  pageSize: number;
}

export const returnsKey = ['sales-returns'] as const;
export const returnsListKey = (query: ReturnsQuery) => [...returnsKey, 'list', query] as const;
export const returnStatsKey = (range: { dateFrom: string; dateTo: string }) => [...returnsKey, 'stats', range] as const;
export const returnKey = (id: string) => [...returnsKey, 'detail', id] as const;
export const purchasesKey = (customerId: string) => [...returnsKey, 'bought', customerId] as const;
export const returnableBillsKey = (customerId: string, search: string) => [...returnsKey, 'bills', customerId, search] as const;
export const returnableBillKey = (id: string) => [...returnsKey, 'bill', id] as const;
export const returnPaperKey = (id: string, paper: 'a4' | 'slip') => [...returnsKey, 'paper', id, paper] as const;

export const fetchReturns = (query: ReturnsQuery, signal?: AbortSignal): Promise<Paginated<SalesReturn>> =>
  apiList<SalesReturn>('/sales-returns', { signal, query: { ...query } });

export const fetchReturnStats = (range: { dateFrom: string; dateTo: string }, signal?: AbortSignal) =>
  apiRequest<ReturnStats>('/sales-returns/stats', { signal, query: { ...range } });

export const fetchReturn = (id: string, signal?: AbortSignal) => apiRequest<SalesReturn>(`/sales-returns/${id}`, { signal });

export const fetchPurchases = (customerId: string, signal?: AbortSignal) =>
  apiRequest<CustomerPurchases>(`/sales-returns/customers/${customerId}/bought`, { signal });

export const fetchReturnableBills = (customerId: string, search: string, signal?: AbortSignal) =>
  apiRequest<ReturnableBillSummary[]>('/sales-returns/bills', {
    signal,
    query: { search, ...(customerId ? { customerId } : {}) },
  });

export const fetchReturnableBill = (id: string, signal?: AbortSignal) =>
  apiRequest<ReturnableBill>(`/sales-returns/bills/${id}`, { signal });

export const createReturn = (body: CreateReturnPayload) => apiRequest<SalesReturn>('/sales-returns', { method: 'POST', body });

export const cancelReturn = (id: string, reason: string) =>
  apiRequest<SalesReturn>(`/sales-returns/${id}/cancel`, { method: 'POST', body: { reason } });

export const fetchReturnPaper = (id: string, paper: 'a4' | 'slip', signal?: AbortSignal) =>
  apiFile(`/sales-returns/${id}/${paper === 'a4' ? 'pdf' : 'slip'}`, { signal });

/** A return moves stock, a balance, cash and profit, so every screen showing one of those reads it again. */
export function useReturnsChanged(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const key of ['sales-returns', 'invoices', 'stock', 'products', 'credits', 'payments', 'cash-counts', 'expenses', 'reports', 'dashboard', 'recovery']) {
      void queryClient.invalidateQueries({ queryKey: [key] });
    }
    void queryClient.invalidateQueries(customerQueriesExceptPicker);
  }, [queryClient]);
}
