import { apiRequest } from '@/lib/api';

export interface BusinessSettings {
  id: string;
  name: string;
  logoPath: string | null;
  address: string | null;
  phone: string | null;
  invoicePrefix: string;
  currency: string;
  /** IANA zone the shop trades in; decides where a reporting day starts. */
  timezone: string;
  defaultCustomerTypeId: string | null;
  defaultPaymentMethod: string;
  /** Decimal, serialised as a string so precision survives the JSON round trip. */
  lowStockThreshold: string;
  /** Standing note printed beneath the items on every invoice; null prints none. */
  invoiceNote: string | null;
  updatedAt: string;
}

export interface BusinessSettingsPayload {
  name: string;
  address: string | null;
  phone: string | null;
  invoicePrefix: string;
  currency: string;
  timezone: string;
  defaultCustomerTypeId: string | null;
  defaultPaymentMethod: string;
  lowStockThreshold: number;
  invoiceNote: string | null;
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
