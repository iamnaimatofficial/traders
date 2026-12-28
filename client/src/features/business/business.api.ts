import { apiRequest } from '@/lib/api';

/**
 * One contact number on the letterhead.
 *
 * `id` is present on a stored number and absent when one is being submitted, so
 * the payload type below narrows it away rather than asking the form to invent
 * an identifier the server assigns.
 */
export interface BusinessPhone {
  id: string;
  /** Optional name for the line. Shown in settings; never printed on an invoice. */
  label: string | null;
  number: string;
}

export interface BusinessSettings {
  id: string;
  name: string;
  logoPath: string | null;
  /** False on a deployment whose filesystem does not keep uploaded files. */
  uploadsEnabled: boolean;
  address: string | null;
  phones: BusinessPhone[];
  invoicePrefix: string;
  currency: string;
  /** IANA zone the shop trades in; decides where a reporting day starts. */
  timezone: string;
  defaultCustomerTypeId: string | null;
  defaultPaymentMethod: string;
  /** Decimal, serialised as a string so precision survives the JSON round trip. */
  lowStockThreshold: string;
  /**
   * Cash already in the drawer when the shop started using this system.
   *
   * Decimal as a string, like every other amount. Read together with
   * `openingCashDate`: cash in hand is this balance plus every cash movement
   * recorded on or after that day.
   */
  openingCashBalance: string;
  /**
   * The day that opening balance was counted, as an ISO timestamp at midnight.
   *
   * Null when no opening position has been declared, and then cash in hand is
   * movement since inception rather than a counted starting point.
   */
  openingCashDate: string | null;
  /** Standing note printed beneath the items on every invoice; null prints none. */
  invoiceNote: string | null;
  /** Whether the invoice prints each line's SKU beneath the product name. */
  invoiceShowSku: boolean;
  /** The roll in the counter's thermal printer; OFF prints A4 invoices only. */
  slipPaper: SlipPaper;
  /** Whether saving a sale opens its slip, ready to print. */
  slipAfterSale: boolean;
  /** Whether New sale shows the scan box for a barcode scanner. */
  barcodeScanner: boolean;
  /** The smallest order the online shop takes, as a decimal string; 0 is no limit. */
  onlineMinimumOrder: string;
  updatedAt: string;
}

/** A thermal printer's roll: 80 mm prints 72 mm wide, 58 mm prints 48 mm. */
export type SlipPaper = 'OFF' | 'MM80' | 'MM58';

export interface BusinessSettingsPayload {
  name: string;
  address: string | null;
  phones: Omit<BusinessPhone, 'id'>[];
  invoicePrefix: string;
  currency: string;
  timezone: string;
  defaultCustomerTypeId: string | null;
  defaultPaymentMethod: string;
  lowStockThreshold: number;
  openingCashBalance: string;
  /** Null withdraws the opening position; the server then counts from inception. */
  openingCashDate: string | null;
  invoiceNote: string | null;
  invoiceShowSku: boolean;
  slipPaper: SlipPaper;
  slipAfterSale: boolean;
  barcodeScanner: boolean;
  onlineMinimumOrder: string;
}

export const businessQueryKey = ['business'] as const;

export const fetchBusiness = (signal?: AbortSignal) => apiRequest<BusinessSettings>('/business', { signal });

export const updateBusiness = (payload: BusinessSettingsPayload) =>
  apiRequest<BusinessSettings>('/business', { method: 'PUT', body: payload });

export function uploadBusinessLogo(file: File) {
  const body = new FormData();
  body.append('logo', file);
  return apiRequest<BusinessSettings>('/business/logo', { method: 'POST', body });
}

export const removeBusinessLogo = () => apiRequest<BusinessSettings>('/business/logo', { method: 'DELETE' });
