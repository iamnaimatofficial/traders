import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';
import type { InvoiceStatus, LineDiscountType } from '@/features/invoices/invoices.api';

/**
 * Order bookings: an order a booker took, waiting for the office.
 *
 * Not a sale until approved, so nothing here moves stock or money.
 */

export type BookingState = 'PENDING' | 'APPROVED' | 'REJECTED' | 'EXPIRED';

/** How far a confirmed online order has got, in this order. */
export type OrderStep = 'PROCESSING' | 'READY' | 'DISPATCHED' | 'DELIVERED';

export interface BookingSummary {
  id: string;
  number: string;
  state: BookingState;
  /** Taken by a booker, or placed by the customer in the online shop. */
  source: 'BOOKER' | 'ONLINE';
  /** Nobody took an online order. */
  bookerId: string | null;
  bookerName: string | null;
  creditedBookerId: string | null;
  creditedBookerName: string | null;
  /** Null while the customer is one the booker asked to have opened. */
  customerId: string | null;
  customerName: string;
  customerActive: boolean;
  newCustomer: {
    name: string;
    phone: string | null;
    address: string | null;
    areaId: string | null;
    areaName: string | null;
  } | null;
  /** What the customer typed in the online shop, kept beside the customer it is matched to. Null for a booker's order. */
  online: {
    name: string;
    phone: string | null;
    address: string | null;
    delivery: 'DELIVER' | 'COLLECT';
    cancelledByCustomer: boolean;
  } | null;
  subtotal: string;
  itemDiscount: string;
  discount: string;
  total: string;
  /** Cash the booker took at the shop: a note for the office, not a payment yet. */
  cashReceived: string;
  notes: string | null;
  bookedAt: string;
  receivedAt: string;
  /** Changes with every save; sent back so that nobody writes over a version they have not seen. */
  updatedAt: string;
  expiresAt: string;
  closedAt: string | null;
  closedByName: string | null;
  rejectReason: string | null;
  invoiceId: string | null;
  invoiceNumber: string | null;
  invoiceStatus: InvoiceStatus | null;
  /** The last step an online order has reached; null while it is only confirmed. */
  step: OrderStep | null;
  /** When the booker last changed the order; null once the office has saved it since. */
  bookerEditedAt: string | null;
  itemCount: number;
}

export interface BookingLine {
  productId: string;
  productName: string;
  unitId: string;
  unitName: string;
  conversion: string;
  quantity: string;
  unitPrice: string;
  discountType: LineDiscountType;
  discountValue: string;
  discount: string;
  lineTotal: string;
  /** Today's list price for this unit. */
  listPrice: string;
  /** Today's stock, in base units. */
  inStock: string;
  productActive: boolean;
  unitActive: boolean;
  imagePath: string | null;
}

export interface BookingDetail extends BookingSummary {
  creditedBookerCanBook: boolean;
  steps: { step: OrderStep; at: string; byName: string | null }[];
  items: BookingLine[];
}

export interface BookingItemPayload {
  productId: string;
  unitId?: string;
  quantity: string;
  unitPrice: string;
  discountType?: LineDiscountType;
  discountValue?: string;
}

export interface NewCustomerPayload {
  name: string;
  phone: string | null;
  address: string | null;
  areaId: string | null;
}

export interface CreateBookingPayload {
  /** One per order, so sending it twice books it once. */
  clientRequestId: string;
  customerId?: string;
  newCustomer?: NewCustomerPayload;
  items: BookingItemPayload[];
  discount: string;
  /** Cash taken at the shop; left out by an order saved before this existed. */
  cashReceived?: string;
  notes: string | null;
  /** When the order was taken, which offline is not when it arrives. */
  bookedAt?: string;
}

export interface UpdateBookingPayload {
  expectedUpdatedAt?: string;
  customerId?: string;
  /** The shop the booker described, changed or put in place of a customer on file. */
  newCustomer?: NewCustomerPayload;
  items?: BookingItemPayload[];
  discount?: string;
  cashReceived?: string;
  notes?: string | null;
  bookerId?: string | null;
}

export interface ApproveBookingPayload {
  expectedUpdatedAt?: string;
  mode: 'confirm' | 'draft';
  paidAmount?: string;
  paymentMethod?: string;
  bankAccountId?: string;
}

export interface ApproveBookingResult {
  booking: BookingDetail;
  invoiceId: string;
  invoiceNumber: string;
}

export interface BookingsQuery {
  status: 'waiting' | 'all';
  /** `mine` limits a reviewer who also books to their own orders. */
  whose?: 'mine' | 'everyone';
  source?: 'all' | 'booker' | 'online';
  /** Only the orders taken on this day of the shop, as `YYYY-MM-DD`. Left out, every day. */
  date?: string;
  page: number;
  pageSize: number;
}

export const bookingsQueryKey = (query?: Partial<BookingsQuery>) => ['bookings', 'list', query ?? {}] as const;
export const bookingQueryKey = (id: string) => ['bookings', 'detail', id] as const;
export const bookingSummaryQueryKey = (date: string, whose: 'mine' | 'everyone' = 'mine') =>
  ['bookings', 'summary', date, whose] as const;
export const pendingBookingsQueryKey = ['bookings', 'pending-count'] as const;

export const fetchBookings = (query: BookingsQuery, signal?: AbortSignal): Promise<Paginated<BookingSummary>> =>
  apiList<BookingSummary>('/bookings', { signal, query: { ...query } });

/** A day of orders, added up by the server: a booker's own, or everyone's for the office. Orders turned down or run out are left out of every figure. */
export interface BookingDaySummary {
  date: string;
  orders: number;
  waiting: number;
  confirmed: number;
  notCounted: number;
  total: string;
  cashReceived: string;
  leftToPay: string;
  /** What was sold in each kind of unit, largest first. A bag and a carton are never added together. */
  units: { unitName: string; quantity: string }[];
  customers: { name: string; orders: number; total: string; cashReceived: string }[];
  products: { productName: string; unitName: string; quantity: string; amount: string }[];
}

export const fetchBookingDaySummary = (date: string, signal?: AbortSignal, whose: 'mine' | 'everyone' = 'mine') =>
  apiRequest<BookingDaySummary>('/bookings/summary', { signal, query: { whose, date } });

export const fetchBooking = (id: string, signal?: AbortSignal) =>
  apiRequest<BookingDetail>(`/bookings/${id}`, { signal });

export const fetchPendingBookingCount = (signal?: AbortSignal) =>
  apiRequest<{ count: number }>('/bookings/pending-count', { signal });

export const createBooking = (payload: CreateBookingPayload, signal?: AbortSignal) =>
  apiRequest<BookingDetail>('/bookings', { method: 'POST', body: payload, signal });

export const updateBooking = (id: string, payload: UpdateBookingPayload) =>
  apiRequest<BookingDetail>(`/bookings/${id}`, { method: 'PATCH', body: payload });

export const deleteBooking = (id: string) => apiRequest<void>(`/bookings/${id}`, { method: 'DELETE' });

export const approveBooking = (id: string, payload: ApproveBookingPayload) =>
  apiRequest<ApproveBookingResult>(`/bookings/${id}/approve`, { method: 'POST', body: payload });

/** `null` goes back to Confirmed. */
export const setOrderStep = (id: string, step: OrderStep | null) =>
  apiRequest<BookingDetail>(`/bookings/${id}/step`, { method: 'POST', body: { step } });

export const rejectBooking = (id: string, reason: string) =>
  apiRequest<BookingDetail>(`/bookings/${id}/reject`, { method: 'POST', body: { reason } });
