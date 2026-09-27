import { apiList, apiRequest } from '@/lib/api';
import type { Paginated, PaginationMeta } from '@/lib/api';

export type PartyType = 'CUSTOMER' | 'SUPPLIER';
export type LedgerEntryType = 'OPENING_BALANCE' | 'INVOICE' | 'PAYMENT' | 'RETURN' | 'ADJUSTMENT' | 'REVERSAL';

/** Starting values only — the field is free text, as the business may settle any way. */
export const SUGGESTED_PAYMENT_METHODS = ['Cash', 'Bank', 'Other'] as const;

export const LEDGER_ENTRY_LABELS: Record<LedgerEntryType, string> = {
  OPENING_BALANCE: 'Opening balance',
  INVOICE: 'Invoice',
  PAYMENT: 'Payment',
  RETURN: 'Return',
  ADJUSTMENT: 'Adjustment',
  REVERSAL: 'Reversal',
};

export interface Payment {
  id: string;
  partyType: PartyType;
  partyId: string;
  partyName: string;
  amount: string;
  date: string;
  paymentMethod: string;
  reference: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: string;
}

export interface OutstandingRow {
  partyId: string;
  name: string;
  contact: string | null;
  /** Where the party is — two shops in this trade often share a name. */
  address: string | null;
  /** The recovery round this customer sits on. Always null for a supplier. */
  areaName: string | null;
  /** Positive means money is owed; negative means the party holds an advance. */
  balance: string;
  creditLimit: string | null;
  active: boolean;
  lastMovementAt: string | null;
}

export interface OutstandingSummary {
  totalOutstanding: string;
  totalAdvance: string;
  partiesOwing: number;
  partiesInAdvance: number;
}

export interface LedgerEntry {
  id: string;
  type: LedgerEntryType;
  amount: string;
  /** Balance after this entry, computed by the database. */
  runningBalance: string;
  referenceType: string | null;
  referenceId: string | null;
  invoiceNumber: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: string;
}

export interface Ledger {
  partyId: string;
  name: string;
  balance: string;
  creditLimit: string | null;
  storedOpeningBalance: string;
  ledgerOpeningBalance: string;
  reconciles: boolean;
  entries: LedgerEntry[];
  entryCount: number;
}

export interface OutstandingQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  balance: 'owing' | 'settled' | 'advance' | 'all';
  /** A round id, `all`, or `none` for customers on no round. Customers only. */
  areaId: string;
  page: number;
  pageSize: number;
}

export interface PaymentsQuery {
  search: string;
  partyType: PartyType | 'all';
  page: number;
  pageSize: number;
}

export interface RecordPaymentPayload {
  partyType: PartyType;
  customerId?: string;
  supplierId?: string;
  amount: string;
  paymentMethod: string;
  reference: string | null;
  notes: string | null;
  clientRequestId: string;
}

export interface RecordPaymentResult {
  payment: Payment;
  balanceBefore: string;
  balanceAfter: string;
  leavesAdvance: boolean;
  replayed: boolean;
}

export interface AdjustmentPayload {
  direction: 'increase' | 'decrease';
  amount: string;
  reason: string;
  notes: string | null;
}

const party = (type: PartyType) => (type === 'CUSTOMER' ? 'customers' : 'suppliers');

export const outstandingQueryKey = (type: PartyType, query?: Partial<OutstandingQuery>) =>
  ['credits', party(type), query ?? {}] as const;
export const ledgerQueryKey = (type: PartyType, partyId: string, page: number) =>
  ['credits', party(type), partyId, 'ledger', page] as const;
export const paymentsQueryKey = (query?: Partial<PaymentsQuery>) => ['payments', query ?? {}] as const;

/** The outstanding list carries a book-wide summary alongside its page. */
export async function fetchOutstanding(
  type: PartyType,
  query: OutstandingQuery,
  signal?: AbortSignal,
): Promise<Paginated<OutstandingRow> & { summary: OutstandingSummary }> {
  const result = await apiList<OutstandingRow>(`/credits/${party(type)}`, { signal, query: { ...query } });
  const meta = result.meta as PaginationMeta & { summary?: OutstandingSummary };
  return {
    ...result,
    summary: meta.summary ?? { totalOutstanding: '0', totalAdvance: '0', partiesOwing: 0, partiesInAdvance: 0 },
  };
}

export const fetchLedger = (type: PartyType, partyId: string, page: number, signal?: AbortSignal) =>
  apiRequest<Ledger>(`/credits/${party(type)}/${partyId}/ledger`, { signal, query: { page, pageSize: 15 } });

export const fetchPayments = (query: PaymentsQuery, signal?: AbortSignal): Promise<Paginated<Payment>> =>
  apiList<Payment>('/payments', { signal, query: { ...query } });

export const recordPayment = (payload: RecordPaymentPayload) =>
  apiRequest<RecordPaymentResult>('/payments', { method: 'POST', body: payload });

export const createAdjustment = (type: PartyType, partyId: string, payload: AdjustmentPayload) =>
  apiRequest<LedgerEntry>(`/credits/${party(type)}/${partyId}/adjustments`, { method: 'POST', body: payload });
