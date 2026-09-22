import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

/**
 * How money moved — Cash, Bank, a cheque, a mobile wallet.
 *
 * Reference data managed in Settings, on the same footing as units and expense
 * categories. The one field that carries weight beyond its label is `isCash`:
 * cash in hand, the cash book and the daily cash summary all count only methods
 * flagged with it, because a bank transfer never reaches the drawer.
 */
export interface PaymentMethod {
  id: string;
  name: string;
  /** Whether money moved this way counts towards cash in hand. */
  isCash: boolean;
  active: boolean;
  /** Payments and expenses recorded against it, so an admin can judge impact. */
  usageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface PaymentMethodsQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  page: number;
  pageSize: number;
}

export const paymentMethodsQueryKey = (query?: Partial<PaymentMethodsQuery>) =>
  ['payment-methods', query ?? {}] as const;

export const fetchPaymentMethods = (
  query: PaymentMethodsQuery,
  signal?: AbortSignal,
): Promise<Paginated<PaymentMethod>> => apiList<PaymentMethod>('/payment-methods', { signal, query: { ...query } });

export const createPaymentMethod = (payload: { name: string; isCash: boolean; active: boolean }) =>
  apiRequest<PaymentMethod>('/payment-methods', { method: 'POST', body: payload });

export const updatePaymentMethod = (
  id: string,
  payload: { name?: string; isCash?: boolean; active?: boolean },
) => apiRequest<PaymentMethod>(`/payment-methods/${id}`, { method: 'PATCH', body: payload });
