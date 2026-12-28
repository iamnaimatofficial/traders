import type { BusinessSettings, BusinessSettingsPayload } from './business.api';
import type { BusinessFormValues } from './business.schema';

/** The fields each business section edits. Together they are the whole record. */
export const DETAILS_FIELDS = ['name', 'address', 'phones'] as const;
export const INVOICING_FIELDS = [
  'invoicePrefix',
  'currency',
  'invoiceNote',
  'invoiceShowSku',
  'slipPaper',
  'slipAfterSale',
  'barcodeScanner',
] as const;
export const DAY_AND_CASH_FIELDS = [
  'timezone',
  'defaultPaymentMethod',
  'defaultCustomerTypeId',
  'lowStockThreshold',
  'openingCashBalance',
  'openingCashDate',
] as const;

export const ONLINE_SHOP_FIELDS = ['onlineMinimumOrder'] as const;

export type DetailsValues = Pick<BusinessFormValues, (typeof DETAILS_FIELDS)[number]>;
export type InvoicingValues = Pick<BusinessFormValues, (typeof INVOICING_FIELDS)[number]>;
export type DayAndCashValues = Pick<BusinessFormValues, (typeof DAY_AND_CASH_FIELDS)[number]>;

/** What a section's inputs hold before the saved record arrives. */
export const EMPTY_BUSINESS_VALUES: BusinessFormValues = {
  name: '',
  address: '',
  phones: [],
  invoicePrefix: '',
  currency: '',
  timezone: '',
  defaultPaymentMethod: '',
  lowStockThreshold: 0,
  openingCashBalance: '0',
  openingCashDate: '',
  defaultCustomerTypeId: '',
  invoiceNote: '',
  invoiceShowSku: true,
  slipPaper: 'OFF',
  slipAfterSale: false,
  barcodeScanner: false,
  onlineMinimumOrder: '',
};

/** The saved record as the inputs edit it: nulls become blanks, and the date loses its time. */
export function toFormValues(settings: BusinessSettings): BusinessFormValues {
  return {
    name: settings.name,
    address: settings.address ?? '',
    phones: settings.phones.map((phone) => ({ label: phone.label ?? '', number: phone.number })),
    invoicePrefix: settings.invoicePrefix,
    currency: settings.currency,
    timezone: settings.timezone,
    defaultPaymentMethod: settings.defaultPaymentMethod,
    lowStockThreshold: Number(settings.lowStockThreshold),
    openingCashBalance: settings.openingCashBalance,
    // A `date` input takes YYYY-MM-DD, and the column is a date — the time part
    // the server sends is always midnight, so trimming it loses nothing.
    openingCashDate: settings.openingCashDate?.slice(0, 10) ?? '',
    defaultCustomerTypeId: settings.defaultCustomerTypeId ?? '',
    invoiceNote: settings.invoiceNote ?? '',
    invoiceShowSku: settings.invoiceShowSku,
    slipPaper: settings.slipPaper,
    slipAfterSale: settings.slipAfterSale,
    barcodeScanner: settings.barcodeScanner,
    onlineMinimumOrder: settings.onlineMinimumOrder,
  };
}

/** What the inputs send to `PUT /business`, which replaces the whole record. */
export function toPayload(values: BusinessFormValues): BusinessSettingsPayload {
  return {
    name: values.name,
    address: values.address.trim() === '' ? null : values.address,
    // A row the user cleared but did not remove is dropped rather than sent as a
    // blank number.
    phones: values.phones
      .filter((phone) => phone.number.trim() !== '')
      .map((phone) => ({
        label: phone.label.trim() === '' ? null : phone.label.trim(),
        number: phone.number.trim(),
      })),
    invoicePrefix: values.invoicePrefix,
    currency: values.currency,
    timezone: values.timezone,
    defaultCustomerTypeId: values.defaultCustomerTypeId === '' ? null : values.defaultCustomerTypeId,
    defaultPaymentMethod: values.defaultPaymentMethod,
    lowStockThreshold: values.lowStockThreshold,
    // A cleared amount is zero — the field is not optional, it is "nothing was in
    // the drawer". A cleared date is null, which is a different statement: no
    // opening position was declared at all, and cash is then counted from the
    // first movement on record.
    openingCashBalance: values.openingCashBalance.trim() === '' ? '0' : values.openingCashBalance.trim(),
    openingCashDate: values.openingCashDate === '' ? null : values.openingCashDate,
    invoiceNote: values.invoiceNote.trim() === '' ? null : values.invoiceNote,
    invoiceShowSku: values.invoiceShowSku,
    slipPaper: values.slipPaper,
    // No printer, no slip to open: the switch is only kept on with a roll set.
    slipAfterSale: values.slipPaper !== 'OFF' && values.slipAfterSale,
    barcodeScanner: values.barcodeScanner,
    onlineMinimumOrder: values.onlineMinimumOrder,
  };
}

/** The listed fields of a full set of values. */
export function pickValues<K extends keyof BusinessFormValues>(
  values: BusinessFormValues,
  fields: readonly K[],
): Pick<BusinessFormValues, K> {
  return Object.fromEntries(fields.map((field) => [field, values[field]])) as Pick<BusinessFormValues, K>;
}
