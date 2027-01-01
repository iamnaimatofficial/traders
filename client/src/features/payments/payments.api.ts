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
  /** The route the paying customer is on now; null for a supplier or a customer on no round. */
  areaName: string | null;
  amount: string;
  date: string;
  paymentMethod: string;
  /** The bank account the money went through; null for cash, or when none was recorded. */
  bankAccountId: string | null;
  /** The account as it read when the payment was made, "Meezan Bank · 0123456789". */
  bankAccountLabel: string | null;
  reference: string | null;
  notes: string | null;
  /** The order booker who collected a customer's money; null when nobody was named. */
  receivedById: string | null;
  receivedByName: string | null;
  createdByName: string;
  createdAt: string;
}

/** An order booker a customer payment can be received by. */
export interface PaymentReceiver {
  id: string;
  name: string;
  /** The rounds they work, by name. */
  routes: string[];
}

export interface PaymentReceivers {
  /** Everyone who can book orders, in name order. */
  bookers: PaymentReceiver[];
  /** The booker of the customer's round, to start on; null when there is none. */
  suggestedId: string | null;
}

/** Where a customer stands against the agreed payment days. `CLEAR` and `NOT_DUE` need no attention. */
export type RecoveryState = 'CLEAR' | 'NOT_DUE' | 'LATE' | 'WARNING' | 'NEEDS_VISIT';

/** How each recovery status reads on screen. */
export const RECOVERY_STATUS_LABELS: Record<RecoveryState, string> = {
  CLEAR: 'Clear',
  NOT_DUE: 'Not due yet',
  LATE: 'Late',
  WARNING: '⚠ Warning',
  NEEDS_VISIT: 'Needs a visit',
};

export interface RecoveryBrief {
  status: RecoveryState;
  /** What is past its agreed days, as a two-decimal string. */
  overdueAmount: string;
  /** Local shop date `YYYY-MM-DD`; null when nothing is open. */
  dueDate: string | null;
  daysLate: number;
  paused: boolean;
}

export interface RecoveryDetail extends RecoveryBrief {
  clockDate: string | null;
  /** The reminder that goes out next; null when none is coming. */
  nextReminder: { step: number; date: string } | null;
  maxReminders: number;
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
  /** Customers only: null for a supplier. */
  recovery: RecoveryBrief | null;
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
  /** Set on a return and on its cancellation. */
  returnNumber?: string | null;
  notes: string | null;
  createdByName: string;
  createdAt: string;
}

export interface Ledger {
  partyId: string;
  name: string;
  /** Contact number on file for a customer; null when there is none. */
  phone: string | null;
  balance: string;
  creditLimit: string | null;
  storedOpeningBalance: string;
  ledgerOpeningBalance: string;
  reconciles: boolean;
  /** Customers only: null for a supplier. */
  recovery: RecoveryDetail | null;
  entries: LedgerEntry[];
  entryCount: number;
}

export interface OutstandingQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  balance: 'owing' | 'settled' | 'advance' | 'all';
  /** A round id, `all`, or `none` for customers on no round. Customers only. */
  areaId: string;
  /** Customers only. Narrows to one recovery status; `all` leaves everyone in. */
  recovery: 'all' | 'late' | 'warning' | 'needs_visit' | 'paused';
  /** Customers only. `daysLate` puts the longest-overdue first. */
  sort: 'balance' | 'daysLate';
  page: number;
  pageSize: number;
}

export interface PaymentsQuery {
  search: string;
  partyType: PartyType | 'all';
  /**
   * A route id, `all`, or `none`. A route is a customer's, so choosing one leaves
   * out every payment made to a supplier — they belong to no route.
   */
  areaId: string;
  /** Local calendar dates, `yyyy-mm-dd`, read in the business time zone. */
  dateFrom?: string;
  dateTo?: string;
  page: number;
  pageSize: number;
}

/**
 * What the totals band over the payment log is asked: the log's filters, without
 * its direction or its paging. Collected and paid out are cards of their own, so
 * narrowing by direction would blank the figure the filter chooses between.
 */
export type PaymentScope = Pick<PaymentsQuery, 'search' | 'areaId' | 'dateFrom' | 'dateTo'>;

export interface PaymentStats {
  /** Money received from customers — cash that physically came in. */
  collected: string;
  receipts: number;
  averageReceipt: string | null;
  largestReceipt: string | null;
  /** Money paid out to suppliers. */
  paidOut: string;
  payments: number;
  /** `collected − paidOut`. */
  net: string;
  /** The method that carried the most of what was collected. */
  topMethod: { method: string; total: string; count: number } | null;
}

export interface RecordPaymentPayload {
  partyType: PartyType;
  customerId?: string;
  supplierId?: string;
  amount: string;
  paymentMethod: string;
  /** Omitted for cash, and when the shop has no account: the server then applies its own rule. */
  bankAccountId?: string;
  /** The order booker who collected a customer's money. Omitted when nobody did: paid at the shop. */
  receivedById?: string;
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

/** More customers than this are refused: one sitting's collection, and one transaction. */
export const DEPOSIT_MAX_ROWS = 200;

export interface DepositRowPayload {
  customerId: string;
  amount: string;
  reference: string | null;
}

/** Money received from many customers at once. What the rows share is said once. */
export interface DepositPayload {
  /** Made when the page opens, so sending the same deposit twice records it once. */
  batchId: string;
  paymentMethod: string;
  /** Omitted for cash, and when the shop has no account: the server then applies its own rule. */
  bankAccountId?: string;
  /** The order booker who collected the money. Omitted when nobody did: paid at the shop. */
  receivedById?: string;
  rows: DepositRowPayload[];
}

export interface DepositRowResult {
  /** Position in the request, from 0. */
  index: number;
  paymentId: string;
  customerId: string;
  customerName: string;
  amount: string;
  reference: string | null;
  balanceBefore: string;
  /** Negative means the customer is now in credit. */
  balanceAfter: string;
  leavesAdvance: boolean;
}

export interface DepositResult {
  batchId: string;
  /** True when this deposit had already been recorded and nothing was written now. */
  replayed: boolean;
  count: number;
  total: string;
  rows: DepositRowResult[];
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
/** Under the `payments` prefix, so recording a payment refreshes the band with the log. */
export const paymentStatsQueryKey = (scope: PaymentScope) => ['payments', 'stats', scope] as const;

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

export const fetchPaymentStats = (scope: PaymentScope, signal?: AbortSignal) =>
  apiRequest<PaymentStats>('/payments/stats', { signal, query: { ...scope } });

export const recordPayment = (payload: RecordPaymentPayload) =>
  apiRequest<RecordPaymentResult>('/payments', { method: 'POST', body: payload });

export const createDeposit = (payload: DepositPayload) =>
  apiRequest<DepositResult>('/payments/deposit', { method: 'POST', body: payload });

export const paymentReceiversQueryKey =(customerId: string) => ['payments', 'receivers', customerId] as const;

/** Who a customer's payment can be received by, and the booker of their round to start on. */
export const fetchPaymentReceivers = (customerId: string, signal?: AbortSignal) =>
  apiRequest<PaymentReceivers>('/payments/receivers', { signal, query: { customerId } });

export const createAdjustment = (type: PartyType, partyId: string, payload: AdjustmentPayload) =>
  apiRequest<LedgerEntry>(`/credits/${party(type)}/${partyId}/adjustments`, { method: 'POST', body: payload });
