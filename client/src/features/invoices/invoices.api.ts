import type { ReturnReason } from '@/features/returns/returns.api';
import { apiFile, apiList, apiRequest } from '@/lib/api';
import type { FileResponse, Paginated } from '@/lib/api';

/**
 * A sale’s position in its lifecycle.
 *
 * DRAFT is a bill being prepared: it has lines and totals but has moved no
 * stock, written no ledger entry and taken no payment, so nothing counts it.
 * It is the only status that can be edited or deleted.
 */
export type InvoiceStatus = 'DRAFT' | 'POSTED' | 'CANCELLED';

export type LineDiscountType = 'AMOUNT' | 'PERCENT';

export interface InvoiceItem {
  id: string;
  productId: string;
  /** Snapshotted at sale time — not the product's current name. */
  productName: string;
  sku: string;
  /** The selling unit, as named at the time of sale. */
  unit: string;
  /** Base units in one sold unit. */
  conversion: string;
  /** In the selling unit. */
  quantity: string;
  /** `quantity × conversion` — what left the shelf. */
  baseQuantity: string;
  unitPrice: string;
  /** `quantity × unitPrice`, before the line discount. */
  lineSubtotal: string;
  discountType: LineDiscountType;
  discountValue: string;
  /** Money taken off this line. */
  discount: string;
  lineTotal: string;
  /** The product's current picture, or null when it has none. Absent on older responses. */
  imagePath?: string | null;
  /** Base units of it brought back. Absent on a list and on older responses. */
  returnedQuantity?: string;
}

export interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  date: string;
  customerId: string;
  /** Human-readable customer number, e.g. `C-000123`. */
  customerCode: string;
  customerName: string;
  customerPhone: string | null;
  /** Sum of the lines before any discount. */
  subtotal: string;
  /** Sum of the per-line discounts. */
  itemDiscount: string;
  /** The invoice-level discount. */
  discount: string;
  total: string;
  paidAmount: string;
  creditAmount: string;
  status: InvoiceStatus;
  itemCount: number;
  createdByName: string;
  /**
   * The order booker credited with the sale, or null when it was not booked on
   * a round. Null means the field is hidden, never shown as "N/A".
   */
  orderBookerId: string | null;
  orderBookerName: string | null;
  createdAt: string;
}

export interface InvoiceDetail extends InvoiceSummary {
  notes: string | null;
  customerAddress: string | null;
  customerTypeName: string;
  items: InvoiceItem[];
  /** What came back from this bill, newest first. Cancelled returns are left out. */
  returns?: { id: string; returnNumber: string; date: string; amount: string; reasons: ReturnReason[] }[];
  updatedAt: string;
}

export interface CreditEvaluation {
  creditLimit: string | null;
  currentBalance: string;
  projectedBalance: string;
  exceedsLimit: boolean;
}

export interface InvoicesQuery {
  search: string;
  customerId: string;
  /** A route id, `all`, or `none` for customers on no route. */
  areaId: string;
  invoiceStatus: InvoiceStatus | 'all';
  dateFrom?: string;
  dateTo?: string;
  page: number;
  pageSize: number;
}

/**
 * What the totals band over the list is asked: the list's filters, without its
 * status or its paging. The band reports posted, cancelled and draft side by side,
 * so the status filter would blank the very figures it chooses between.
 */
export type InvoiceScope = Pick<InvoicesQuery, 'search' | 'customerId' | 'areaId' | 'dateFrom' | 'dateTo'>;

export interface InvoiceStats {
  /** Posted sales only: a cancelled sale did not happen and a draft has not yet. */
  sales: string;
  invoices: number;
  /** Taken at the counter with the sale. */
  paidAtSale: string;
  /** Left owing by the posted invoices. */
  onCredit: string;
  /** `sales ÷ invoices`; null when there are no posted invoices to average. */
  average: string | null;
  cancelled: { count: number; value: string };
  drafts: { count: number; value: string };
}

export interface CreateInvoicePayload {
  customerId: string;
  items: {
    productId: string;
    /** Omitted for the product's base unit. */
    unitId?: string;
    quantity: string;
    unitPrice: string;
    discountType?: LineDiscountType;
    discountValue?: string;
  }[];
  discount: string;
  paidAmount: string;
  paymentMethod?: string;
  /**
   * The bank account the money taken with the sale went into. Omitted for cash, for a
   * sale with nothing paid, and when the shop has no account — the server then applies
   * its own rule (the default account for a bank payment).
   */
  bankAccountId?: string;
  notes: string | null;
  /**
   * The order booker to credit. Omitted when the person posting is themselves
   * a booker — the server credits them — or when the sale was not booked on a
   * round at all.
   */
  orderBookerId?: string;
  /** Idempotency key; a retry with the same value returns the existing invoice. */
  clientRequestId: string;
  /**
   * When the sale was made, if not now. Sent for a sale rung up offline and
   * synced later, so it is dated when it happened rather than when it arrived.
   */
  date?: string;
  /**
   * Save the bill without committing the sale.
   *
   * A draft writes the document and nothing else — no stock movement, no ledger
   * entry, no payment — and is numbered in its own `DRAFT-000001` series so an
   * abandoned one leaves no gap in the invoice book. `postDraft` commits it.
   */
  draft?: boolean;
}

export interface CreateInvoiceResult {
  invoice: InvoiceDetail;
  credit: CreditEvaluation;
  replayed: boolean;
}

export const invoicesQueryKey = (query?: Partial<InvoicesQuery>) => ['invoices', 'list', query ?? {}] as const;
/** Under the `invoices` prefix, so every mutation that refreshes the list refreshes the band. */
export const invoiceStatsQueryKey = (scope: InvoiceScope) => ['invoices', 'stats', scope] as const;
export const invoiceQueryKey = (id: string) => ['invoices', 'detail', id] as const;
export const customerCreditQueryKey = (customerId: string) => ['invoices', 'credit', customerId] as const;

export const fetchInvoices = (query: InvoicesQuery, signal?: AbortSignal): Promise<Paginated<InvoiceSummary>> =>
  apiList<InvoiceSummary>('/invoices', { signal, query: { ...query } });

export const fetchInvoiceStats = (scope: InvoiceScope, signal?: AbortSignal) =>
  apiRequest<InvoiceStats>('/invoices/stats', { signal, query: { ...scope } });

export const fetchInvoice = (id: string, signal?: AbortSignal) =>
  apiRequest<InvoiceDetail>(`/invoices/${id}`, { signal });

export const fetchCustomerCredit = (customerId: string, signal?: AbortSignal) =>
  apiRequest<CreditEvaluation>(`/invoices/customer-credit/${customerId}`, { signal });

export const createInvoice = (payload: CreateInvoicePayload, signal?: AbortSignal) =>
  apiRequest<CreateInvoiceResult>('/invoices', { method: 'POST', body: payload, signal });

export const updateInvoiceNotes = (id: string, notes: string | null) =>
  apiRequest<InvoiceDetail>(`/invoices/${id}`, { method: 'PATCH', body: { notes } });

export const cancelInvoice = (id: string, reason: string | null) =>
  apiRequest<InvoiceDetail>(`/invoices/${id}/cancel`, { method: 'POST', body: { reason } });

/** Replaces a draft’s contents. The whole body is sent: the lines are a set. */
export const replaceDraft = (id: string, payload: Omit<CreateInvoicePayload, 'clientRequestId' | 'draft'>) =>
  apiRequest<CreateInvoiceResult>(`/invoices/${id}/draft`, { method: 'PUT', body: payload });

/** Commits a draft: issues a real invoice number, moves stock, writes the ledger. */
export const postDraft = (id: string) =>
  apiRequest<CreateInvoiceResult>(`/invoices/${id}/post`, { method: 'POST' });

/** Deletes a draft outright. Nothing was posted, so there is nothing to reverse. */
export const discardDraft = (id: string) => apiRequest<void>(`/invoices/${id}`, { method: 'DELETE' });

export const invoicePdfQueryKey = (id: string) => ['invoices', 'pdf', id] as const;

/**
 * The printable invoice as bytes, for the in-app preview.
 *
 * The server renders the document; the browser only holds the file long enough
 * to show it, print it, or save it. Nothing is assembled here.
 */
export const fetchInvoicePdf = (id: string, signal?: AbortSignal): Promise<FileResponse> =>
  apiFile(`/invoices/${id}/pdf`, { signal });

export const invoiceSlipQueryKey = (id: string) => ['invoices', 'slip', id] as const;

/** The invoice as a thermal printer's slip, on the roll set in Business settings. */
export const fetchInvoiceSlip = (id: string, signal?: AbortSignal): Promise<FileResponse> =>
  apiFile(`/invoices/${id}/slip`, { signal });

/** The invoice PDF's URL, for a plain link. `download` asks for an attachment. */
export function invoicePdfUrl(invoiceId: string, options: { download?: boolean } = {}): string {
  const base = import.meta.env.VITE_API_BASE_URL ?? '/api';
  return `${base}/invoices/${invoiceId}/pdf${options.download ? '?download=true' : ''}`;
}
