import { globSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { InvoiceDocument } from '../../src/modules/documents/invoice-document.service.js';
import { renderInvoicePdf } from '../../src/modules/documents/invoice-pdf.js';
import type { StatementDocument } from '../../src/modules/documents/ledger-document.service.js';
import { renderStatementPdf } from '../../src/modules/documents/ledger-pdf.js';
import { countPages } from '../../src/modules/documents/pdf.js';
import { contentStream, drawnImages, printedText } from '../helpers/pdf-content.js';

/**
 * Urdu on the A4 documents.
 *
 * The standard PDF faces have no Urdu letters: handed Urdu, they print a row of wrong Latin
 * ones. So Urdu must be set as a picture, and none of it may reach the page as text.
 */

const NOTE = 'مال چیک کر کے وصول کریں۔ شکریہ';

const line = {
  index: 1, productName: 'Basmati Rice 5kg', sku: 'RICE-5KG', unit: 'bag', quantity: '3', unitPrice: '2500.00',
  lineSubtotal: '7500.00', discount: '0.00', lineTotal: '7500.00',
};

const business: InvoiceDocument['business'] = {
  name: 'Naimat Traders', address: '12 Market Road, Lahore', phones: ['0300 1234567'], currency: 'PKR',
  timezone: 'Asia/Karachi', logo: null, note: null, showSku: true,
};
const customer: InvoiceDocument['customer'] = { code: 'C-000042', name: 'Ali Hassan', phone: null, address: null, typeName: 'Retail' };

const invoice = (overrides: Partial<InvoiceDocument> = {}): InvoiceDocument => ({
  business, invoiceNumber: 'NT-000012', date: new Date('2026-09-01T09:30:00Z'), status: 'POSTED', voidLabel: null, customer,
  lines: [line], subtotal: '7500.00', itemDiscount: '0.00', itemsTotal: '7500.00', discount: '0.00', totalDiscount: '0.00',
  total: '7500.00', paidAmount: '0.00', creditAmount: '7500.00', previousBalance: '0.00', totalBalance: '7500.00', balanceDue: '7500.00',
  currencyName: 'Rupees', amountInWords: 'Seven Thousand Five Hundred Rupees', notes: null, preparedBy: 'Admin User', orderBookerName: null,
  generatedAt: new Date('2026-09-01T10:00:00Z'), filename: 'invoice-NT-000012.pdf', ...overrides,
});

/** Text beyond the Latin the documents use themselves: what Urdu turns into in a standard face. */
const wrongLetters = (pdf: Buffer): string[] => printedText(pdf).split('\n').filter((run) => /[^\x20-\x7e\u0095-\u0097\u00b7]/.test(run));

describe('Urdu on the invoice', () => {
  it.each([
    ['the note on this sale', invoice({ notes: NOTE })],
    ['the standing note', invoice({ business: { ...business, note: NOTE } })],
    ['the shop name', invoice({ business: { ...business, name: 'نعمت ٹریڈرز' } })],
    ['the shop address', invoice({ business: { ...business, address: 'عبدالی مارکیٹ' } })],
    ['the customer name', invoice({ customer: { ...customer, name: 'علی حسن' } })],
    ['a product name', invoice({ lines: [{ ...line, productName: 'باسمتی چاول' }] })],
    ['a unit', invoice({ lines: [{ ...line, unit: 'بوری' }] })],
  ])('sets %s as a picture, never as wrong letters', async (_what, document) => {
    const pdf = await renderInvoicePdf(document);

    expect(drawnImages(pdf)).toBe(1);
    expect(wrongLetters(pdf)).toEqual([]);
    expect(countPages(pdf)).toBe(1);
  });

  it('keeps English lines of a mixed note as text, each line on its own', async () => {
    const pdf = await renderInvoicePdf(invoice({ notes: `Deliver on Tuesday.\n${NOTE}\nCall first.` }));

    expect(drawnImages(pdf)).toBe(1);
    expect(printedText(pdf)).toContain('Deliver on Tuesday.');
    expect(printedText(pdf)).toContain('Call first.');
  });

  it('prints the code beside a product named in Urdu', async () => {
    expect(printedText(await renderInvoicePdf(invoice({ lines: [{ ...line, productName: 'باسمتی چاول' }] })))).toContain('RICE-5KG');
  });

  it('sets the notes on a light panel, and draws none without a note', async () => {
    const panel = (pdf: Buffer) => /0\.95294\d* 0\.96078\d* 0\.96862\d* scn/.test(contentStream(pdf));

    expect(panel(await renderInvoicePdf(invoice({ notes: NOTE })))).toBe(true);
    expect(panel(await renderInvoicePdf(invoice({ notes: 'Deliver on Tuesday.' })))).toBe(true);
    expect(panel(await renderInvoicePdf(invoice()))).toBe(false);
  });

  it('sets the notes smaller than the rest of the invoice', async () => {
    const content = contentStream(await renderInvoicePdf(invoice({ notes: 'Deliver on Tuesday.', business: { ...business, note: 'Check the goods.' } })));
    const sizes = new Set([...content.matchAll(/\/F\d+ ([\d.]+) Tf/g)].map((match) => Number(match[1])));

    expect(sizes).toContain(7);
    expect(sizes).toContain(8);
  });

  it('moves the closing block to a new page when the longest note does not fit under the items', async () => {
    const lines = Array.from({ length: 20 }, (_, index) => ({ ...line, index: index + 1 }));
    const longest = `${NOTE} `.repeat(40).slice(0, 1000);

    expect(countPages(await renderInvoicePdf(invoice({ lines })))).toBe(1);
    expect(countPages(await renderInvoicePdf(invoice({ lines, notes: longest })))).toBe(2);
  });

  it('carries a note of very many lines over pages rather than off the paper', async () => {
    const pdf = await renderInvoicePdf(invoice({ notes: Array.from({ length: 200 }, (_, index) => `L${index + 1}`).join('\n') }));

    expect(printedText(pdf)).toContain('L200');
    expect(countPages(pdf)).toBeLessThanOrEqual(5);
  });
});

describe('Urdu on the account statement', () => {
  const statement: StatementDocument = {
    business, party: 'customer', partyLabel: 'Customer', name: 'Ali Hassan', code: 'C-000042', contact: null, phone: null, address: null,
    route: null, creditLimit: null, periodLabel: 'All dates', dateFrom: null, dateTo: null, openingBalance: '0.00', totalCharges: '7500.00',
    totalPayments: '0.00', closingBalance: '7500.00', currentBalance: '7500.00', generatedAt: new Date('2026-09-01T10:00:00Z'), filename: 'statement.pdf',
    entries: [{ date: new Date('2026-09-01T09:30:00Z'), description: 'Sale', reference: 'NT-000012', charge: '7500.00', payment: null, balance: '7500.00', notes: null, recordedBy: 'Admin User' }],
  };

  it('sets the note of an entry as a picture', async () => {
    const pdf = await renderStatementPdf({ ...statement, entries: [{ ...statement.entries[0]!, notes: NOTE }] });

    expect(drawnImages(pdf)).toBe(1);
    expect(wrongLetters(pdf)).toEqual([]);
  });

  it('sets the name of the account as a picture wherever it is printed', async () => {
    const pdf = await renderStatementPdf({ ...statement, name: 'علی حسن' });

    expect(drawnImages(pdf)).toBeGreaterThan(0);
    expect(wrongLetters(pdf)).toEqual([]);
  });
});

describe('the fonts on the live server', () => {
  it('are named in vercel.json, which packs only files it is told of or sees imported', () => {
    const { functions } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { functions: Record<string, { includeFiles: string }> };
    // Vercel refuses a longer pattern, and with it the whole deployment.
    expect(functions['api/index.js']!.includeFiles.length).toBeLessThanOrEqual(256);
    const packed = globSync(functions['api/index.js']!.includeFiles).map((file) => file.replaceAll('\\', '/'));
    const fonts = 'node_modules/@fontsource';

    for (const weight of [400, 600, 700]) expect(packed).toContain(`${fonts}/noto-nastaliq-urdu/files/noto-nastaliq-urdu-arabic-${weight}-normal.woff2`);
    for (const weight of [400, 600, 700, 800]) {
      expect(packed).toContain(`${fonts}/sora/files/sora-latin-${weight}-normal.woff2`);
      expect(packed).toContain(`${fonts}/sora/files/sora-latin-${weight}-normal.woff`);
    }
    for (const font of ['sora', 'noto-nastaliq-urdu']) expect(packed).toContain(`${fonts}/${font}/package.json`);
    expect(packed).toContain('assets/logo.png');
  });
});
