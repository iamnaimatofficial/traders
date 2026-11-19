import { readFileSync } from 'node:fs';
import path from 'node:path';
import { inflateSync } from 'node:zlib';
import { create } from 'fontkit';
import type { Font } from 'fontkit';
import { describe, expect, it } from 'vitest';
import type { InvoiceDocument, InvoiceDocumentLine } from '../../src/modules/documents/invoice-document.service.js';
import { renderInvoiceSlip } from '../../src/modules/documents/invoice-slip-pdf.js';

/**
 * The thermal slip: what it says, in what order, and the page it is printed on. Drawn for
 * real from an invoice document, the same one the A4 invoice is drawn from.
 */

const LOGO = readFileSync(path.join(import.meta.dirname, '../../assets/logo.png'));

const line = (overrides: Partial<InvoiceDocumentLine>): InvoiceDocumentLine => ({
  index: 1,
  productName: 'Spicy Nimko',
  sku: 'WOOW-SN-001',
  unit: 'Box',
  quantity: '10',
  unitPrice: '240',
  lineSubtotal: '2400',
  discount: '0',
  lineTotal: '2400',
  ...overrides,
});

const invoice = (overrides: Partial<InvoiceDocument> = {}): InvoiceDocument => ({
  business: {
    name: 'Naimat Traders',
    address: 'Shop 4, Main Bazaar, Iqbal Town, Lahore',
    phones: ['0321-4567890', '042-35761234'],
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    logo: LOGO,
    note: 'Please check the stock and amount against this bill on the spot.',
    showSku: true,
  },
  invoiceNumber: 'NT-000123',
  // 3:45 PM in Karachi.
  date: new Date('2026-11-19T10:45:00.000Z'),
  status: 'POSTED',
  voidLabel: null,
  customer: { code: 'C-000045', name: 'Ali Traders', phone: '0300-1234567', address: 'Shop 14, Iqbal Town Main Bazaar', typeName: 'Retailer' },
  lines: [
    line({}),
    line({ index: 2, productName: 'Degi Papar', sku: 'WOOW-DP-002', quantity: '6', lineSubtotal: '1440', discount: '40', lineTotal: '1400' }),
    line({ index: 3, productName: "Fish'O Bugles - Sweet & Spicy", sku: 'WOOW-FBS-010', quantity: '8', lineSubtotal: '1920', lineTotal: '1920' }),
    line({ index: 4, productName: 'Dum Biryani', sku: 'WOOW-DB-008', unit: 'pkt', quantity: '24', unitPrice: '10', lineSubtotal: '240', lineTotal: '240' }),
  ],
  subtotal: '6000',
  itemDiscount: '40',
  itemsTotal: '5960',
  discount: '60',
  totalDiscount: '100',
  total: '5900',
  paidAmount: '2000',
  creditAmount: '3900',
  previousBalance: '12500',
  totalBalance: '18400',
  balanceDue: '16400',
  currencyName: 'Rupees',
  amountInWords: 'Sixteen Thousand Four Hundred Rupees',
  notes: null,
  preparedBy: 'Sara',
  orderBookerName: 'Imran Yousaf',
  generatedAt: new Date('2026-11-19T10:47:00.000Z'),
  filename: 'invoice-NT-000123.pdf',
  ...overrides,
});

/** The page's size in the PDF, in points. */
const mediaBox = (pdf: Buffer): number[] => {
  const match = /\/MediaBox \[([^\]]+)\]/.exec(pdf.toString('latin1'));
  if (!match?.[1]) throw new Error('No page size in the PDF');
  return match[1].trim().split(/\s+/).map(Number);
};

/** The pictures placed on the slip: each carries one transparency mask. */
const images = (pdf: Buffer): number => pdf.toString('latin1').split('/SMask ').length - 1;

/** Every font embedded in the PDF, read back out of it. */
function embeddedFonts(pdf: Buffer): Font[] {
  const text = pdf.toString('latin1');
  return [...text.matchAll(/\/FontFile2 (\d+) 0 R/g)].map(([, id]) => {
    const start = text.indexOf(`\n${id} 0 obj`);
    const from = text.indexOf('stream', start) + 'stream'.length;
    const body = text.slice(from, text.indexOf('endstream', from)).replace(/^\r?\n/, '').replace(/\r?\n$/, '');
    return create(inflateSync(Buffer.from(body, 'latin1'))) as Font;
  });
}

describe('the thermal slip', () => {
  it('says what the A4 invoice says, in the approved order', async () => {
    const { text } = await renderInvoiceSlip(invoice(), 80);

    expect(text).toEqual([
      'Shop 4, Main Bazaar, Iqbal Town, Lahore',
      '0321-4567890, 042-35761234',
      'Sales Invoice',
      'Invoice #',
      'NT-000123',
      'Date',
      '19 Nov 2026, 3:45 PM',
      'Order Booker',
      'Imran Yousaf',
      'Prepared by',
      'Sara',
      'Ali Traders',
      'C-000045',
      '0300-1234567',
      'Shop 14, Iqbal Town Main Bazaar',
      'Item',
      'Amount',
      '1',
      'Spicy Nimko',
      '10 Box × 240.00',
      '2,400.00',
      'WOOW-SN-001',
      '2',
      'Degi Papar',
      '6 Box × 240.00',
      '1,440.00',
      'less discount 40.00',
      'WOOW-DP-002',
      '3',
      "Fish'O Bugles - Sweet & Spicy",
      '8 Box × 240.00',
      '1,920.00',
      'WOOW-FBS-010',
      '4',
      'Dum Biryani',
      '24 pkt × 10.00',
      '240.00',
      'WOOW-DB-008',
      '4 items',
      'Subtotal',
      '6,000.00',
      'Discount',
      '100.00',
      'Invoice Total',
      'Rs 5,900.00',
      'Previous Balance',
      '12,500.00',
      'Payment Received',
      '2,000.00',
      'Outstanding Balance',
      'Rs 16,400.00',
      'Amount in Words: Sixteen Thousand Four Hundred Rupees Only',
      'Note: Please check the stock and amount against this bill on the spot.',
      'Received by',
      'Thank you for always being with us.',
    ]);
  });

  it('is a page the width of the roll, as long as its contents', async () => {
    for (const width of [80, 58] as const) {
      const slip = await renderInvoiceSlip(invoice(), width);
      const [, , pageWidth, pageHeight] = mediaBox(slip.pdf);

      expect(slip.pdf.subarray(0, 5).toString()).toBe('%PDF-');
      expect(slip.widthMm).toBe(width);
      expect(pageWidth).toBeCloseTo((width * 72) / 25.4, 1);
      expect(pageHeight).toBeCloseTo((slip.heightMm * 72) / 25.4, 1);
      // Long enough for the logo, the details, four items and the totals; short of wasted paper.
      expect(slip.heightMm).toBeGreaterThan(150);
      expect(slip.heightMm).toBeLessThan(260);
    }
  });

  it('embeds fonts a PDF reader can draw: every letter has its outline', async () => {
    // A subset made from the WOFF2 files came out with no outlines, and the slip printed blank.
    const fonts = embeddedFonts((await renderInvoiceSlip(invoice(), 80)).pdf);

    expect(fonts.length).toBe(4);
    for (const [at, font] of fonts.entries()) {
      // A subset has no character map, so its letters are read by number; 0 is the blank box.
      const letters = Array.from({ length: font.numGlyphs - 1 }, (_, id) => font.getGlyph(id + 1));
      expect(letters.length, `font ${at}`).toBeGreaterThan(5);
      expect(letters.every((glyph) => glyph.path.commands.length > 0 || glyph.advanceWidth > 0), `font ${at}`).toBe(true);
      expect(letters.filter((glyph) => glyph.path.commands.length > 0).length, `font ${at}`).toBeGreaterThan(5);
    }
  });

  it('grows with every item, and wraps a long name rather than cutting it', async () => {
    const four = await renderInvoiceSlip(invoice(), 80);
    const lines = Array.from({ length: 12 }, (_, at) => line({ index: at + 1, productName: `Product ${at + 1}` }));
    const twelve = await renderInvoiceSlip(invoice({ lines }), 80);
    const longName = 'Fish’O Bugles - Sweet & Spicy Family Value Pack With Extra Masala';
    const short = await renderInvoiceSlip(invoice({ lines: [line({})] }), 58);
    const long = await renderInvoiceSlip(invoice({ lines: [line({ productName: longName })] }), 58);

    expect(twelve.heightMm).toBeGreaterThan(four.heightMm + 60);
    expect(long.text).toContain(longName);
    expect(long.heightMm).toBeGreaterThan(short.heightMm + 3);
  });

  it('marks a draft or a cancelled sale as not a valid invoice, before anything else', async () => {
    const draft = await renderInvoiceSlip(invoice({ status: 'DRAFT', voidLabel: 'DRAFT', invoiceNumber: 'DRAFT-000004' }), 80);
    const cancelled = await renderInvoiceSlip(invoice({ status: 'CANCELLED', voidLabel: 'CANCELLED' }), 58);

    expect(draft.text[0]).toBe('DRAFT: NOT A VALID INVOICE');
    expect(cancelled.text[0]).toBe('CANCELLED: NOT A VALID INVOICE');
  });

  it('leaves out what the invoice does not have: a booker, a discount, item codes, a note', async () => {
    const plain = invoice({
      orderBookerName: null,
      business: { ...invoice().business, showSku: false, note: null },
      lines: [line({})],
    });
    const { text } = await renderInvoiceSlip(plain, 80);

    expect(text).not.toContain('Order Booker');
    expect(text.some((said) => said.startsWith('less discount'))).toBe(false);
    expect(text).not.toContain('WOOW-SN-001');
    expect(text.some((said) => said.startsWith('Note:'))).toBe(false);
    expect(text).toContain('1 item');
  });

  it('prints the logo in black and white, or the shop’s name where there is no logo', async () => {
    const withLogo = await renderInvoiceSlip(invoice(), 80);
    const withoutLogo = await renderInvoiceSlip(invoice({ business: { ...invoice().business, logo: null } }), 80);

    expect(images(withLogo.pdf)).toBe(1);
    expect(withLogo.text).not.toContain('Naimat Traders');
    expect(images(withoutLogo.pdf)).toBe(0);
    expect(withoutLogo.text[0]).toBe('Naimat Traders');
  });

  it('sets a name written in Urdu by its own shaping, as a picture of itself', async () => {
    const urdu = invoice({
      customer: { ...invoice().customer, name: 'علی ٹریڈرز' },
      lines: [line({ productName: 'نمکو 14 گرام' })],
    });
    const { text, pdf } = await renderInvoiceSlip(urdu, 58);

    expect(text).toContain('علی ٹریڈرز');
    expect(text).toContain('نمکو 14 گرام');
    // The logo, and the two Urdu names.
    expect(images(pdf)).toBe(3);
  });

  it('names a currency other than rupees by its code, and the file after the invoice', async () => {
    const dirhams = await renderInvoiceSlip(invoice({ business: { ...invoice().business, currency: 'AED' } }), 80);

    expect(dirhams.text).toContain('AED 5,900.00');
    expect(dirhams.filename).toBe('invoice-NT-000123-slip.pdf');
  });
});
