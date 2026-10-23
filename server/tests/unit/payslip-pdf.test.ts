import { describe, expect, it } from 'vitest';
import { countPages } from '../../src/modules/documents/pdf.js';
import { renderPayslipPdf } from '../../src/modules/documents/payslip-pdf.js';
import type { PayslipDocument, PayslipDocumentLine } from '../../src/modules/documents/payslip-document.service.js';

/**
 * The payslip PDF, rendered from a finished document with no database.
 *
 * What can be checked of a PDF without opening it: that it is one, that it has the
 * number of pages it should, and — because the signature block is pinned to the foot
 * of the page and a page break is where layout code goes wrong — that the largest
 * payslip the system allows still comes out on a single page.
 */

const business = {
  name: 'Naimat Traders',
  address: 'Shop 14, Main Bazaar, Lahore',
  phones: ['042 1234567', '0300 1234567'],
  currency: 'PKR',
  timezone: 'Asia/Karachi',
  logo: null,
  note: null,
  showSku: true,
};

const lines = (count: number, prefix: string): PayslipDocumentLine[] =>
  Array.from({ length: count }, (_, index) => ({ description: `${prefix} ${index + 1}`, amount: '1000' }));

const document = (overrides: Partial<PayslipDocument> = {}): PayslipDocument => ({
  business,
  number: 'PS-000001',
  status: 'UNPAID',
  voidLabel: null,
  periodMonth: '2026-10',
  periodLabel: 'October 2026',
  employee: { name: 'Ali Raza', role: 'Staff', cnic: '35202-1234567-1' },
  earnings: [
    { description: 'Basic salary', amount: '50000' },
    { description: 'Eid bonus', amount: '5000' },
    { description: 'Sales (commission)', amount: '1500.5' },
  ],
  deductions: [
    { description: 'Advance recovery (deduction)', amount: '2000' },
    { description: 'Late arrivals (deduction)', amount: '250.25' },
  ],
  totalEarnings: '56500.5',
  totalDeductions: '2250.25',
  netSalary: '54250.25',
  amountInWords: 'Fifty Four Thousand Two Hundred Fifty Rupees and Twenty Five Paisas Only',
  paidAt: null,
  paidMethod: null,
  paidReference: null,
  notes: null,
  preparedBy: 'Owner',
  generatedAt: new Date('2026-10-25T08:00:00Z'),
  filename: 'payslip-ps-000001-ali-raza.pdf',
  ...overrides,
});

describe('the payslip PDF', () => {
  it('is a real PDF, on one page', async () => {
    const bytes = await renderPayslipPdf(document());

    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(bytes.length).toBeGreaterThan(2000);
    expect(countPages(bytes)).toBe(1);
  });

  it('renders each state: unpaid, paid, and cancelled with its watermark', async () => {
    const unpaid = await renderPayslipPdf(document());
    const paid = await renderPayslipPdf(
      document({ status: 'PAID', paidAt: new Date('2026-10-25T07:30:00Z'), paidMethod: 'Cash', paidReference: 'RCPT-9' }),
    );
    const cancelled = await renderPayslipPdf(document({ status: 'CANCELLED', voidLabel: 'CANCELLED' }));

    for (const bytes of [unpaid, paid, cancelled]) {
      expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
      expect(countPages(bytes)).toBe(1);
    }
    // They are different documents, not one with the status ignored.
    expect(paid.equals(unpaid)).toBe(false);
    expect(cancelled.equals(unpaid)).toBe(false);
  });

  it('fits the largest payslip the system allows — 24 lines — on a single page, signatures included', async () => {
    const bytes = await renderPayslipPdf(
      document({ earnings: [{ description: 'Basic salary', amount: '50000' }, ...lines(11, 'Bonus')], deductions: lines(12, 'Deduction') }),
    );

    expect(countPages(bytes)).toBe(1);
  });

  it('copes with a commission-only employee, who has no basic salary line and no deductions', async () => {
    const bytes = await renderPayslipPdf(
      document({
        earnings: [{ description: 'October commission', amount: '37500' }],
        deductions: [],
        totalEarnings: '37500',
        totalDeductions: '0',
        netSalary: '37500',
      }),
    );

    expect(countPages(bytes)).toBe(1);
  });

  it('copes with long names, a long address, long notes and no CNIC or role', async () => {
    const bytes = await renderPayslipPdf(
      document({
        business: { ...business, name: 'Naimat Traders & Sons International Wholesale Distribution Company Limited', address: 'x '.repeat(120) },
        employee: { name: 'Muhammad Abdul Rehman bin Abdullah al-Haj Ahmed Khan of Lahore', role: null, cnic: null },
        earnings: [{ description: 'A very long description of an allowance that goes on and on '.repeat(3), amount: '5000' }],
        notes: 'A note that is rather long. '.repeat(20),
      }),
    );

    expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(countPages(bytes)).toBeLessThanOrEqual(2);
  });

  it('renders money that is large, and money with paisa', async () => {
    const bytes = await renderPayslipPdf(
      document({ totalEarnings: '123456789.55', totalDeductions: '0.05', netSalary: '123456789.50' }),
    );

    expect(countPages(bytes)).toBe(1);
  });

  it('is built from the document alone — the same document gives the same pages', async () => {
    const first = await renderPayslipPdf(document());
    const second = await renderPayslipPdf(document());

    expect(countPages(first)).toBe(countPages(second));
  });
});
