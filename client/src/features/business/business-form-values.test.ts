import { describe, expect, it } from 'vitest';
import { EMPTY_BUSINESS_VALUES, pickValues, toFormValues, toPayload } from './business-form-values';
import type { BusinessFormValues } from './business.schema';

const values: BusinessFormValues = {
  ...EMPTY_BUSINESS_VALUES,
  name: 'Naimat Traders',
  address: '12 Market Road',
  phones: [{ label: 'Shop', number: '+92 300 1234567' }],
  invoicePrefix: 'NT-',
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  defaultPaymentMethod: 'Cash',
  lowStockThreshold: 5,
  openingCashBalance: '12500.00',
  openingCashDate: '2026-09-01',
  invoiceNote: 'Check the stock on the spot.',
};

describe('toPayload', () => {
  it('sends a blank address, note and default customer type as null', () => {
    expect(toPayload({ ...values, address: '  ', invoiceNote: '', defaultCustomerTypeId: '' })).toMatchObject({
      address: null,
      invoiceNote: null,
      defaultCustomerTypeId: null,
    });
  });

  it('drops phone rows whose number was cleared, and trims the rows it keeps', () => {
    const phones = [
      { label: ' Shop ', number: ' 0300 1112223 ' },
      { label: 'Owner', number: '   ' },
      { label: '', number: '042 111 222' },
    ];

    expect(toPayload({ ...values, phones }).phones).toEqual([
      { label: 'Shop', number: '0300 1112223' },
      { label: null, number: '042 111 222' },
    ]);
  });

  it('reads a blank opening amount as zero and a blank date as no opening position', () => {
    expect(toPayload({ ...values, openingCashBalance: ' ', openingCashDate: '' })).toMatchObject({
      openingCashBalance: '0',
      openingCashDate: null,
    });
  });

  it('keeps the opening amount a decimal string', () => {
    expect(toPayload({ ...values, openingCashBalance: ' 9000.50 ' }).openingCashBalance).toBe('9000.50');
  });
});

describe('toFormValues', () => {
  it('turns nulls into blanks and keeps only the day of the opening date', () => {
    const form = toFormValues({
      id: 'b1',
      name: 'Naimat Traders',
      logoPath: null,
      uploadsEnabled: true,
      address: null,
      phones: [],
      invoicePrefix: 'NT-',
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      defaultCustomerTypeId: null,
      defaultPaymentMethod: 'Cash',
      lowStockThreshold: '5',
      openingCashBalance: '0',
      openingCashDate: '2026-09-01T00:00:00.000Z',
      invoiceNote: null,
      invoiceShowSku: true,
      slipPaper: 'MM58',
      slipAfterSale: true,
      barcodeScanner: true,
      onlineMinimumOrder: '1000',
      updatedAt: '2026-09-01T10:00:00.000Z',
    });

    expect(form).toMatchObject({
      address: '',
      defaultCustomerTypeId: '',
      invoiceNote: '',
      openingCashDate: '2026-09-01',
      lowStockThreshold: 5,
      slipPaper: 'MM58',
      slipAfterSale: true,
      barcodeScanner: true,
      onlineMinimumOrder: '1000',
    });
  });
});

describe('the barcode scanner switch', () => {
  it('is off until a shop turns it on, and is sent as it stands', () => {
    expect(EMPTY_BUSINESS_VALUES.barcodeScanner).toBe(false);
    expect(toPayload({ ...values, barcodeScanner: true })).toMatchObject({ barcodeScanner: true });
    // Sent when off too: an absent switch would leave the stored one as it was.
    expect(toPayload({ ...values, barcodeScanner: false })).toMatchObject({ barcodeScanner: false });
  });
});

describe('the thermal printer settings', () => {
  it('never sends the slip-after-sale switch on without a printer to print it', () => {
    expect(toPayload({ ...values, slipPaper: 'OFF', slipAfterSale: true })).toMatchObject({ slipPaper: 'OFF', slipAfterSale: false });
    expect(toPayload({ ...values, slipPaper: 'MM80', slipAfterSale: true })).toMatchObject({ slipPaper: 'MM80', slipAfterSale: true });
  });
});

describe('pickValues', () => {
  it('keeps only the listed fields', () => {
    expect(pickValues(values, ['name', 'currency'] as const)).toEqual({ name: 'Naimat Traders', currency: 'PKR' });
  });
});
