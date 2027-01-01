import { describe, expect, it } from 'vitest';
import type { InvoiceDocumentBusiness } from '../../src/modules/documents/invoice-document.service.js';
import { renderReturnPdf, renderReturnSlip, returnDocument } from '../../src/modules/documents/return-note.js';
import type { SalesReturnView } from '../../src/modules/sales-returns/sales-return.service.js';
import { printedText } from '../helpers/pdf-content.js';

const business: InvoiceDocumentBusiness = {
  name: 'Naimat Traders',
  address: 'Main Bazaar, Mardan',
  phones: ['0300 1234567'],
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  logo: null,
  note: null,
  showSku: false,
};

const item = (overrides: Partial<SalesReturnView['items'][number]> = {}): SalesReturnView['items'][number] => ({
  id: 'a',
  productId: 'p',
  productName: 'Milk Pack 1L',
  sku: 'MILK',
  unitName: 'pkt',
  conversion: '1',
  quantity: '6',
  unitPrice: '232.38',
  lineTotal: '1394.28',
  reason: 'DAMAGED',
  restocked: false,
  invoiceId: 'i',
  invoiceNumber: 'NT-002098',
  ...overrides,
});

const note = (overrides: Partial<SalesReturnView> = {}): SalesReturnView => ({
  id: 'r',
  returnNumber: 'RN-000012',
  date: new Date('2026-12-31T10:45:00Z'),
  status: 'POSTED',
  customerId: 'c',
  customerCode: 'C-000045',
  customerName: 'Bismillah Traders',
  customerPhone: '0312 9876543',
  customerAddress: null,
  total: '1394.28',
  cashPaid: '394.28',
  offBalance: '1000',
  previousBalance: '600',
  newBalance: '-400',
  notes: 'Boxes were wet',
  cancelReason: null,
  cancelledAt: null,
  createdByName: 'Bilal Ahmed',
  items: [item()],
  ...overrides,
});

const slip = async (view: SalesReturnView, width: 80 | 58 = 80) => (await renderReturnSlip(returnDocument(business, view), width)).text;

describe('the return note', () => {
  it('prints what came back, why, and how it was given back', async () => {
    const text = await slip(note());
    for (const words of [
      'Sales Return Note', 'RN-000012', '31 Dec 2026, 3:45 PM', 'For invoice #', 'NT-002098', 'Bismillah Traders',
      'Milk Pack 1L', '6 pkt × 232.38', 'Reason: Damaged', 'Return Total', 'Rs 1,394.28', 'Cash given back', '394.28',
      'Taken off balance', '1,000.00', 'Previous Balance', '600.00', 'Balance Now', '400.00 advance', 'Boxes were wet', 'Customer signature',
    ]) expect(text).toContain(words);
  });

  it('names each item’s bill when they came from different ones', async () => {
    const text = await slip(note({ items: [item(), item({ invoiceNumber: 'NT-002101' }), item({ invoiceId: null, invoiceNumber: null })] }));
    expect(text).not.toContain('For invoice #');
    expect(text.filter((line) => line.startsWith('Bill'))).toEqual(['Bill NT-002098', 'Bill NT-002101']);
  });

  it('leaves the balance out for a passer-by paid in cash', async () => {
    const text = await slip(note({ cashPaid: '1394.28', offBalance: '0', previousBalance: '0', newBalance: '0' }));
    expect(text).not.toContain('Balance Now');
    expect(text).not.toContain('Taken off balance');
  });

  it('cannot pass as good once cancelled', async () => {
    expect((await slip(note({ status: 'CANCELLED' })))[0]).toBe('CANCELLED: NOT A VALID RETURN');
  });

  it('says the same on A4, with the bill column only when it is needed', async () => {
    const one = printedText(await renderReturnPdf(returnDocument(business, note())));
    for (const words of ['Sales Return Note', 'RN-000012', 'NT-002098', 'Milk Pack 1L', 'Damaged', '1,394.28', '400.00 advance', 'Customer signature', 'Authorised signature'])
      expect(one).toContain(words);
    expect(one).not.toContain('No bill');
    const mixed = printedText(await renderReturnPdf(returnDocument(business, note({ items: [item(), item({ invoiceId: null, invoiceNumber: null })] }))));
    expect(mixed).toContain('No bill');
  });
});
