import { apiFile, apiList, apiRequest } from '@/lib/api';
import type { FileResponse, Paginated } from '@/lib/api';

export type InvoiceStatus = 'POSTED' | 'CANCELLED';

export interface InvoiceItem {
  id: string;
  productId: string;
  /** Snapshotted at sale time — not the product's current name. */
  productName: string;
  sku: string;
  unit: string;
  quantity: string;
  unitPrice: string;
  lineTotal: string;
}

export interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  date: string;
  customerId: string;
  customerName: string;
  customerPhone: string | null;
  subtotal: string;
  discount: string;
  total: string;
  paidAmount: string;
  creditAmount: string;
  status: InvoiceStatus;
  itemCount: number;
  createdByName: string;
  createdAt: string;
}

export interface InvoiceDetail extends InvoiceSummary {
  notes: string | null;
  customerAddress: string | null;
  customerTypeName: string;
  items: InvoiceItem[];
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
  invoiceStatus: InvoiceStatus | 'all';
  dateFrom?: string;
  dateTo?: string;
  page: number;
  pageSize: number;
}

export interface CreateInvoicePayload {
  customerId: string;
  items: { productId: string; quantity: string; unitPrice: string }[];
  discount: string;
  paidAmount: string;
  paymentMethod?: string;
  notes: string | null;
  /** Idempotency key; a retry with the same value returns the existing invoice. */
  clientRequestId: string;
}

export interface CreateInvoiceResult {
  invoice: InvoiceDetail;
  credit: CreditEvaluation;
  replayed: boolean;
}

export const invoicesQueryKey = (query?: Partial<InvoicesQuery>) => ['invoices', 'list', query ?? {}] as const;
export const invoiceQueryKey = (id: string) => ['invoices', 'detail', id] as const;
export const customerCreditQueryKey = (customerId: string) => ['invoices', 'credit', customerId] as const;

export const fetchInvoices = (query: InvoicesQuery, signal?: AbortSignal): Promise<Paginated<InvoiceSummary>> =>
  apiList<InvoiceSummary>('/invoices', { signal, query: { ...query } });

export const fetchInvoice = (id: string, signal?: AbortSignal) =>
  apiRequest<InvoiceDetail>(`/invoices/${id}`, { signal });

export const fetchCustomerCredit = (customerId: string, signal?: AbortSignal) =>
  apiRequest<CreditEvaluation>(`/invoices/customer-credit/${customerId}`, { signal });

export const createInvoice = (payload: CreateInvoicePayload) =>
  apiRequest<CreateInvoiceResult>('/invoices', { method: 'POST', body: payload });

export const updateInvoiceNotes = (id: string, notes: string | null) =>
  apiRequest<InvoiceDetail>(`/invoices/${id}`, { method: 'PATCH', body: { notes } });

export const cancelInvoice = (id: string, reason: string | null) =>
  apiRequest<InvoiceDetail>(`/invoices/${id}/cancel`, { method: 'POST', body: { reason } });

export const invoicePdfQueryKey = (id: string) => ['invoices', 'pdf', id] as const;

/**
 * The printable invoice as bytes, for the in-app preview.
 *
 * The server renders the document; the browser only holds the file long enough
 * to show it, print it, or save it. Nothing is assembled here.
 */
export const fetchInvoicePdf = (id: string, signal?: AbortSignal): Promise<FileResponse> =>
  apiFile(`/invoices/${id}/pdf`, { signal });

/** The invoice PDF's URL, for a plain link. `download` asks for an attachment. */
export function invoicePdfUrl(invoiceId: string, options: { download?: boolean } = {}): string {
  const base = import.meta.env.VITE_API_BASE_URL ?? '/api';
  return `${base}/invoices/${invoiceId}/pdf${options.download ? '?download=true' : ''}`;
}
