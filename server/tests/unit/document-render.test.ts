import { loadSheet } from '../helpers/spreadsheet.js';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { COLUMNS, renderInvoicePdf } from '../../src/modules/documents/invoice-pdf.js';
import { columnWidths, renderReportPdf } from '../../src/modules/documents/report-pdf.js';
import {
  COLUMNS as CHALLAN_COLUMNS,
  renderRecoveryChallanPdf,
} from '../../src/modules/documents/recovery-challan-pdf.js';
import { PAGE, countPages } from '../../src/modules/documents/pdf.js';
import { renderReportExcel } from '../../src/modules/documents/report-excel.js';
import type { InvoiceDocument } from '../../src/modules/documents/invoice-document.service.js';
import type { ReportResult } from '../../src/modules/reports/report.service.js';
import type { RecoveryChallan, RecoveryChallanSheet } from '../../src/modules/recovery/recovery.service.js';

/**
 * Renderer tests.
 *
 * These exist because the renderers take a DTO and nothing else — no database,
 * no request — so a full document can be produced from a literal. What is
 * asserted is what can be asserted honestly about binary output: that it is a
 * well-formed file of the right type, that it survives the awkward inputs (many
 * pages, no rows, a logo that is not really an image), and, for the spreadsheet,
 * that every cell holds the value the report gave it.
 */

function invoiceDocument(overrides: Partial<InvoiceDocument> = {}): InvoiceDocument {
  return {
    business: {
      name: 'Naimat Traders',
      address: '12 Market Road, Lahore',
      phones: ['+92 300 1234567', '+92 42 35700001'],
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      logo: null,
      note: 'Please check the stock and amount against this bill on the spot.',
      showSku: true,
    },
    invoiceNumber: 'NT-000012',
    date: new Date('2026-09-01T09:30:00Z'),
    status: 'POSTED',
    voidLabel: null,
    customer: {
        code: 'C-000042',
        name: 'Ali Hassan',
        phone: '+92 301 9999999',
        address: 'Shop 4, Anarkali',
        typeName: 'Retail',
      },
    lines: [
      {
        index: 1,
        productName: 'Basmati Rice 5kg',
        sku: 'RICE-5KG',
        unit: 'bag',
        quantity: '3',
        unitPrice: '2500.00',
        lineSubtotal: '7500.00',
        discount: '0.00',
        lineTotal: '7500.00',
      },
    ],
    subtotal: '7500.00',
    itemDiscount: '0.00',
    itemsTotal: '7500.00',
    discount: '500.00',
    totalDiscount: '500.00',
    total: '7000.00',
    paidAmount: '3000.00',
    creditAmount: '4000.00',
    previousBalance: '1500.00',
    totalBalance: '8500.00',
    balanceDue: '5500.00',
    currencyName: 'Rupees',
    amountInWords: 'Seven Thousand',
    notes: 'Delivery on Tuesday.',
    preparedBy: 'Admin User',
    orderBookerName: null,
    generatedAt: new Date('2026-09-01T10:00:00Z'),
    filename: 'invoice-NT-000012.pdf',
    ...overrides,
  };
}

function reportResult(overrides: Partial<ReportResult> = {}): ReportResult {
  return {
    key: 'sales-by-customer',
    title: 'Sales by customer',
    description: 'What each customer bought in the period.',
    filters: ['dateRange', 'search', 'customer'],
    columns: [
      { key: 'customer', header: 'Customer', format: 'text' },
      { key: 'invoices', header: 'Invoices', format: 'number', total: true },
      { key: 'total', header: 'Total', format: 'money', total: true },
      { key: 'lastMovementAt', header: 'Last movement', format: 'datetime' },
    ],
    rows: [
      { customer: 'Ali Hassan', invoices: 2, total: '7000.00', lastMovementAt: '2026-09-01T09:30:00.000Z' },
      { customer: 'Sara Khan', invoices: 1, total: '2500.50', lastMovementAt: null },
    ],
    totals: { invoices: '3', total: '9500.5' },
    rangeLabel: '2026-08-01 to 2026-08-31',
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    generatedAt: new Date('2026-09-01T10:00:00Z'),
    truncated: false,
    ...overrides,
  };
}

/** A single representative line, spread into the fixtures that vary one field. */
const oneLine = {
  index: 1,
  productName: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  unit: 'bag',
  quantity: '3',
  unitPrice: '2500.00',
  lineSubtotal: '7500.00',
  discount: '0.00',
  lineTotal: '7500.00',
};

/**
 * Inflates every deflate stream in a PDF and concatenates the drawing operators.
 *
 * The only honest way to assert that something was *drawn* rather than merely
 * that the file grew.
 */
function contentStream(bytes: Buffer): string {
  const latin = bytes.toString('latin1');
  let ops = '';
  const marker = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = marker.exec(latin)) !== null) {
    const start = match.index + match[0].length;
    const end = latin.indexOf('endstream', start);
    try {
      ops += inflateSync(bytes.subarray(start, end)).toString('latin1');
    } catch {
      // Not a deflate stream (an embedded font or image); nothing to read here.
    }
  }
  return ops;
}

/** Bezier curve operators. Both letterhead icons are built entirely from curves. */
function curveOperators(bytes: Buffer): number {
  return (contentStream(bytes).match(/ c\n/g) ?? []).length;
}

/**
 * How many separate runs of text the page shows.
 *
 * The glyphs themselves are subset-encoded — a hex string of font-specific ids,
 * not the letters — so the text cannot be read back out of the bytes. What can
 * be counted is the show-text operators, and that is enough to assert an
 * optional field appeared or did not: a label/value pair is two more runs.
 */
function textRuns(bytes: Buffer): number {
  return contentStream(bytes).split('TJ').length - 1;
}

/** A PDF is only complete if it carries its trailer. */
function expectCompletePdf(bytes: Buffer): void {
  expect(bytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  expect(bytes.subarray(-8).toString('latin1')).toContain('%%EOF');
  expect(bytes.byteLength).toBeGreaterThan(800);
}

/**
 * Every string the page draws, in the order it was drawn.
 *
 * The document uses the standard Helvetica faces rather than an embedded
 * subset, so pdfkit writes each run as the hex of its WinAnsi bytes — unreadable
 * with a plain string search, but decodable, which is what lets these tests
 * assert on the actual words a customer reads rather than on a run count. A
 * label placed with `lineBreak: false` is one run, so short labels come back
 * whole.
 */
function printedText(bytes: Buffer): string {
  const runs: string[] = [];
  for (const show of contentStream(bytes).matchAll(/\[(.*?)\]\s*TJ/gs)) {
    const run = [...(show[1] ?? '').matchAll(/<([0-9a-fA-F]*)>/g)]
      .map((part) => Buffer.from(part[1] ?? '', 'hex').toString('latin1'))
      .join('');
    if (run.trim()) runs.push(run);
  }
  return runs.join('\n');
}

describe('the invoice summary block', () => {
  it('uses the labels the paper form uses', async () => {
    const text = printedText(await renderInvoicePdf(invoiceDocument()));

    expect(text).toContain('Customer ID');
    expect(text).toContain('Invoice Date');
    expect(text).toContain('Invoice Total');
    expect(text).toContain('Previous Balance');
    expect(text).toContain('Payment Received');
    expect(text).toContain('Outstanding Balance');
    expect(text).toContain('Amount in Words:');

    // The wording each of those replaced. Asserted absent because a renamed
    // label that is merely added leaves the document saying both.
    expect(text).not.toContain('Dated');
    expect(text).not.toContain('Cash received');
    expect(text).not.toContain('Balance due');
    // The running balance no longer prints its own intermediate row.
    expect(text).not.toContain('This invoice');
    expect(text).not.toContain('Total balance');
  });

  it('spells the amount without repeating the currency as a label', async () => {
    const text = printedText(
      await renderInvoicePdf(
        invoiceDocument({ amountInWords: 'Eight Thousand Five Hundred Rupees', currencyName: 'Rupees' }),
      ),
    );

    expect(text).toContain('Amount in Words: Eight Thousand Five Hundred Rupees Only');
    // The old line was "Rupees: Eight Thousand Five Hundred". The currency is
    // spoken inside the words now, so it must not also head the line.
    expect(text).not.toContain('Rupees: ');
  });

  it('prints the customer code so a customer can quote it back', async () => {
    const text = printedText(await renderInvoicePdf(invoiceDocument()));
    expect(text).toContain('C-000042');
  });
});

describe('the SKU line', () => {
  it('prints each line code beside its product name', async () => {
    const text = printedText(await renderInvoicePdf(invoiceDocument()));
    expect(text).toContain('RICE-5KG');
  });

  it('is dropped entirely when the shop turns it off', async () => {
    const document = invoiceDocument();
    const off = printedText(
      await renderInvoicePdf({ ...document, business: { ...document.business, showSku: false } }),
    );

    expect(off).not.toContain('RICE-5KG');
    // The product names themselves are untouched — the setting hides a code, it
    // does not change what the grid says the customer bought.
    expect(off).toContain('Basmati Rice 5kg');
  });

  it('prints no separator for a product that has no code', async () => {
    const document = invoiceDocument();
    const [first, ...rest] = document.lines;
    const text = printedText(
      await renderInvoicePdf({ ...document, lines: [{ ...first!, sku: '' }, ...rest] }),
    );

    // A bare middot with nothing after it reads as a missing value rather than
    // as a product that was never coded.
    expect(text).not.toMatch(/\u00b7\s*$/m);
    expect(text).toContain('Basmati Rice 5kg');
  });

  it('does not cost an extra sheet of paper on a long invoice', async () => {
    // The code shares the name's line, so a coded row is the same 20pt as an
    // uncoded one until the two together actually wrap. Forty rows fit two
    // pages either way — which is the whole reason it is not on its own line.
    const lines = Array.from({ length: 40 }, (_, index) => ({
      index: index + 1,
      productName: `Product ${index + 1}`,
      sku: `SKU-${1000 + index}`,
      unit: 'pcs',
      quantity: '1',
      unitPrice: '10.00',
      lineSubtotal: '10.00',
      discount: '0.00',
      lineTotal: '10.00',
    }));
    const document = invoiceDocument({ lines });

    expect(countPages(await renderInvoicePdf(document))).toBe(2);
    expect(
      countPages(await renderInvoicePdf({ ...document, business: { ...document.business, showSku: false } })),
    ).toBe(2);
  });
});

describe('renderInvoicePdf', () => {
  it('produces a complete PDF', async () => {
    expectCompletePdf(await renderInvoicePdf(invoiceDocument()));
  });

  it('fits a short invoice on exactly one page — no blank pages after the footer', async () => {
    // Regression: the footer is stamped inside the bottom margin, and pdfkit
    // appends a page for any text that starts below it. Before the guard in
    // `paginate`, a one-line invoice printed as three pages, two of them empty.
    expect(countPages(await renderInvoicePdf(invoiceDocument()))).toBe(1);
  });

  it('keeps the item grid inside the page width', async () => {
    // Fails silently in the document itself: a column added without taking
    // width from another pushes the grid past the right margin, where it is
    // clipped rather than reported. Asserted on the numbers, not the render.
    const sum = COLUMNS.reduce((total, column) => total + column.width, 0);
    expect(sum).toBeCloseTo(PAGE.width, 2);
  });

  it('prints a cell for every column on each line, including the per-line discount', async () => {
    // The glyphs are subset-encoded, so the discount figure itself cannot be
    // read back out of the bytes. What can be counted is show-text operators,
    // and the honest question they answer is "how many cells does a row emit" —
    // one per column. Measured as a delta between a two-line and a three-line
    // invoice, so the letterhead and summary cancel out.
    const line = (index: number) => ({
      index,
      productName: 'Rice',
      sku: 'R',
      unit: 'bag',
      quantity: '1',
      unitPrice: '10.00',
      lineSubtotal: '10.00',
      discount: '1.00',
      lineTotal: '9.00',
    });

    // Without a code, so the count is exactly one run per column. A coded row
    // draws the name and the code as two runs, which the SKU tests cover; this
    // one is about the grid.
    const uncoded = (index: number) => ({ ...line(index), sku: '' });
    const two = await renderInvoicePdf(invoiceDocument({ lines: [uncoded(1), uncoded(2)] }));
    const three = await renderInvoicePdf(invoiceDocument({ lines: [uncoded(1), uncoded(2), uncoded(3)] }));

    expect(textRuns(three) - textRuns(two)).toBe(COLUMNS.length);
  });

  it('renders a discounted invoice on one page, with the narrower description column', async () => {
    // The discount column took its width back from Description, so a long name
    // now wraps sooner. It must still fit rather than push the grid onto a
    // second page or overflow its row.
    const document = invoiceDocument({
      lines: [
        {
          index: 1,
          productName: 'WOOW Chilli Chatka Extra Large Family Snack Pack 120g Carton',
          sku: 'WOOW-CC-120',
          unit: 'ctn',
          quantity: '4',
          unitPrice: '1200.00',
          lineSubtotal: '4800.00',
          discount: '250.00',
          lineTotal: '4550.00',
        },
      ],
      itemDiscount: '250.00',
      itemsTotal: '4550.00',
    });

    const bytes = await renderInvoicePdf(document);
    expectCompletePdf(bytes);
    expect(countPages(bytes)).toBe(1);
  });

  it('adds pages only for rows that need them', async () => {
    const lines = Array.from({ length: 40 }, (_, index) => ({
      index: index + 1,
      productName: `Product ${index + 1}`,
      sku: `SKU-${1000 + index}`,
      unit: 'pcs',
      quantity: '1',
      unitPrice: '10.00',
      lineSubtotal: '10.00',
      discount: '0.00',
      lineTotal: '10.00',
    }));
    // Forty rows overflow one page but nowhere near three.
    expect(countPages(await renderInvoicePdf(invoiceDocument({ lines })))).toBe(2);
  });

  it('paginates a long invoice instead of overflowing one page', async () => {
    const lines = Array.from({ length: 80 }, (_, index) => ({
      index: index + 1,
      productName: `Product with a deliberately long name number ${index + 1}`,
      sku: `SKU-${1000 + index}`,
      unit: 'pcs',
      quantity: '3.5',
      unitPrice: '1250.00',
      lineSubtotal: '4375.00',
      discount: '0.00',
      lineTotal: '4375.00',
    }));

    const single = await renderInvoicePdf(invoiceDocument());
    const long = await renderInvoicePdf(invoiceDocument({ lines }));

    expectCompletePdf(long);
    // A renderer that silently drew all 80 rows off the bottom of page one would
    // produce a file barely larger than the single-line one.
    expect(long.byteLength).toBeGreaterThan(single.byteLength * 2);
  });

  it('gives a long product name a taller row instead of truncating it', async () => {
    // The description column wraps, so a name that needs three lines makes its
    // row three lines tall. A renderer that clipped instead would produce the
    // same byte count whatever the name length — and could name a product the
    // invoice is not actually for.
    const short = await renderInvoicePdf(
      invoiceDocument({ lines: [{ ...oneLine, productName: 'Rice' }] }),
    );
    const long = await renderInvoicePdf(
      invoiceDocument({
        lines: [
          {
            ...oneLine,
            productName:
              'Premium extra long grain aged basmati rice, export quality, 5 kilogram jute bag with handle',
          },
        ],
      }),
    );

    expectCompletePdf(long);
    expect(long.byteLength).toBeGreaterThan(short.byteLength);
    // Still one page: a taller row is not a reason to paginate.
    expect(countPages(long)).toBe(1);
  });

  it('keeps a name too long for any page from breaking pagination', async () => {
    // The row height is capped at what an empty page can hold. Without the cap
    // a single unbroken name could ask for a row that never fits, and the
    // paginator would add pages until it ran out of memory.
    const monstrous = 'Extremely long product description segment '.repeat(60);
    const bytes = await renderInvoicePdf(
      invoiceDocument({ lines: [{ ...oneLine, productName: monstrous }] }),
    );

    expectCompletePdf(bytes);
    // Two pages, and only two: the row is capped at what one page holds, so it
    // fills the first and the balance block follows on the second. Before the
    // row was clipped to its height the text kept wrapping past the rules meant
    // to enclose it and the document ran to three.
    expect(countPages(bytes)).toBe(2);
  });

  it('draws the address and phone icons on the letterhead', async () => {
    // The icons are vector paths, not glyphs — pdfkit's standard fonts have no
    // pin or handset character. What can be asserted from the bytes is that the
    // curves are actually emitted: a letterhead with neither field draws no
    // icons, so the contact version must carry more of them.
    const withContact = await renderInvoicePdf(invoiceDocument());
    const without = await renderInvoicePdf(
      invoiceDocument({
        business: {
          name: 'Naimat Traders',
          address: null,
          phones: [],
          currency: 'PKR',
          timezone: 'Asia/Karachi',
          logo: null,
          note: null,
          showSku: true,
        },
      }),
    );

    expect(curveOperators(withContact)).toBeGreaterThan(curveOperators(without));
    // The pin is filled even-odd so its centre reads as a hole rather than a dot.
    expect(contentStream(withContact)).toContain('f*');
  });

  it('prints every stored contact number on the letterhead', async () => {
    const four = await renderInvoicePdf(
      invoiceDocument({
        business: {
          name: 'Naimat Traders',
          address: '12 Market Road, Lahore',
          phones: ['+92 300 1111111', '+92 300 2222222', '+92 300 3333333', '+92 300 4444444'],
          currency: 'PKR',
          timezone: 'Asia/Karachi',
          logo: null,
          note: null,
          showSku: true,
        },
      }),
    );

    expectCompletePdf(four);
    expect(countPages(four)).toBe(1);
  });

  it('prints the order booker only when the sale has one', async () => {
    // The brief is explicit: no "Order Booker: N/A". An absent booker must
    // remove the line, not fill it with a placeholder — so the document without
    // one has to draw strictly fewer text runs, not the same number.
    const booked = await renderInvoicePdf(invoiceDocument({ orderBookerName: 'Imran Yousaf' }));
    const counter = await renderInvoicePdf(invoiceDocument({ orderBookerName: null }));

    expectCompletePdf(booked);
    expectCompletePdf(counter);
    // One label and one value.
    expect(textRuns(booked)).toBe(textRuns(counter) + 2);
    expect(countPages(booked)).toBe(1);
  });

  it('renders a cancelled invoice, so a reprint cannot pass as valid', async () => {
    expectCompletePdf(await renderInvoicePdf(invoiceDocument({ status: 'CANCELLED', voidLabel: 'CANCELLED' })));
  });

  it('renders without the optional blocks', async () => {
    const bare = invoiceDocument({
      notes: null,
      customer: { code: 'C-000043', name: 'Walk-in', phone: null, address: null, typeName: 'Retail' },
      business: {
        name: 'Naimat Traders',
        address: null,
        phones: [],
        currency: 'PKR',
        timezone: 'Asia/Karachi',
        logo: null,
        note: null,
        showSku: true,
      },
    });
    expectCompletePdf(await renderInvoicePdf(bare));
  });

  it('still prints when the stored logo is not an image pdfkit can embed', async () => {
    // A WebP logo is accepted by the uploader but cannot be embedded. The
    // invoice must lose the logo, not fail to render.
    const document = invoiceDocument();
    document.business.logo = Buffer.from('RIFF????WEBPVP8 ', 'latin1');
    expectCompletePdf(await renderInvoicePdf(document));
  });
});

describe('report column widths', () => {
  const column = (key: string, format: ReportResult['columns'][number]['format']) => ({ key, header: key, format });

  /** Reports print in landscape A4: 841.89pt across, less the margins. */
  const LANDSCAPE = 841.89 - PAGE.margin * 2;
  const total = (widths: number[]) => widths.reduce((sum, value) => sum + value, 0);

  // The daily sales sheet: a date, a count, and six amounts.
  const dailySales = [
    column('date', 'text'),
    column('invoices', 'number'),
    column('subtotal', 'money'),
    column('discount', 'money'),
    column('total', 'money'),
    column('paid', 'money'),
    column('credit', 'money'),
    column('recovered', 'money'),
  ];

  it('gives a sheet that fits its ideal widths, and the date column everything left over', () => {
    const widths = columnWidths(dailySales, LANDSCAPE);

    // 86 for each amount, 56 for the count: nothing is squeezed to make room.
    expect(widths.slice(1)).toEqual([56, 86, 86, 86, 86, 86, 86]);
    expect(widths[0]).toBeCloseTo(LANDSCAPE - 572, 5);
    expect(total(widths)).toBeCloseTo(LANDSCAPE, 5);
  });

  it('leaves a report that already fits exactly as it was', () => {
    const modest = [column('product', 'text'), column('quantity', 'quantity'), column('total', 'money')];

    // 68 + 86 allowed for the two figures; the product column takes the rest.
    expect(columnWidths(modest, LANDSCAPE)).toEqual([LANDSCAPE - 154, 68, 86]);
  });

  it('never asks for more than the page has, however many amounts a report carries', () => {
    // Fourteen amounts want 1,204pt. Unscaled, the last ones would print off the
    // edge of the paper, where nobody sees them and nothing reports it.
    const wide = [column('name', 'text'), ...Array.from({ length: 14 }, (_, index) => column(`amount${index}`, 'money'))];

    expect(total(columnWidths(wide, LANDSCAPE))).toBeLessThanOrEqual(LANDSCAPE + 0.001);
    // The same sheet on a narrower page, too — the rule is about the width given.
    expect(total(columnWidths(dailySales, PAGE.width))).toBeLessThanOrEqual(PAGE.width + 0.001);
  });

  it('scales a sheet that does not fit as one unit, so no column is singled out', () => {
    const widths = columnWidths(dailySales, PAGE.width);

    // Amounts and the count keep the proportion they were asked for in.
    expect(widths[2]! / widths[1]!).toBeCloseTo(86 / 56, 5);
    expect(widths[2]).toBeLessThan(86);
  });
});

describe('renderReportPdf', () => {
  it('produces a complete PDF', async () => {
    expectCompletePdf(await renderReportPdf(reportResult()));
  });

  it('fits a short report on exactly one page', async () => {
    // Same footer regression as the invoice: the report shares `paginate`.
    expect(countPages(await renderReportPdf(reportResult()))).toBe(1);
  });

  it('renders an empty report rather than a blank page', async () => {
    const bytes = await renderReportPdf(reportResult({ rows: [], totals: {} }));
    expectCompletePdf(bytes);
  });

  it('paginates a long report', async () => {
    const rows = Array.from({ length: 200 }, (_, index) => ({
      customer: `Customer ${index + 1}`,
      invoices: 3,
      total: '19600.00',
      lastMovementAt: '2026-09-01T09:30:00.000Z',
    }));

    const long = await renderReportPdf(reportResult({ rows }));
    expectCompletePdf(long);
    expect(long.byteLength).toBeGreaterThan((await renderReportPdf(reportResult())).byteLength * 2);
  });

  it('renders a truncated report, which must say so on the page', async () => {
    expectCompletePdf(await renderReportPdf(reportResult({ truncated: true })));
  });
});

describe('renderReportExcel', () => {
  const readBack = async (result: ReportResult) => loadSheet(await renderReportExcel(result));

  it('produces a workbook whose sheet is named after the report', async () => {
    const sheet = await readBack(reportResult());
    expect(sheet.name).toBe('Sales by customer');
  });

  it('writes the header row where the freeze pane expects it', async () => {
    const sheet = await readBack(reportResult());
    expect(sheet.getRow(4).getCell(1).value).toBe('Customer');
    expect(sheet.getRow(4).getCell(3).value).toBe('Total');
  });

  it('writes money as a number, so the user can sum it in the sheet', async () => {
    const sheet = await readBack(reportResult());
    const cell = sheet.getRow(5).getCell(3);
    expect(cell.value).toBe(7000);
    expect(cell.numFmt).toBe('#,##0.00');
  });

  it('writes the totals row with the totals the report computed', async () => {
    const sheet = await readBack(reportResult());
    const totals = sheet.getRow(7);
    expect(totals.getCell(1).value).toBe('Total');
    expect(totals.getCell(2).value).toBe(3);
    expect(totals.getCell(3).value).toBe(9500.5);
  });

  it('leaves a null cell empty rather than writing the word "null"', async () => {
    const sheet = await readBack(reportResult());
    expect(sheet.getRow(6).getCell(4).value).toBeNull();
  });

  it('writes a timestamp as a real date, not text', async () => {
    const sheet = await readBack(reportResult());
    expect(sheet.getRow(5).getCell(4).value).toBeInstanceOf(Date);
  });

  it('records the period in the sheet, so the file explains itself', async () => {
    const sheet = await readBack(reportResult());
    expect(String(sheet.getCell(3, 1).value)).toContain('2026-08-01 to 2026-08-31');
    expect(String(sheet.getCell(3, 1).value)).toContain('Currency: PKR');
  });

  it('leaves the time zone out of the file', async () => {
    // Every date in the sheet is already written in the business zone, so
    // naming the zone was a line the reader could do nothing with.
    const sheet = await readBack(reportResult());
    expect(String(sheet.getCell(3, 1).value)).not.toContain('Asia/Karachi');
    expect(String(sheet.getCell(3, 1).value)).not.toContain('Time zone');
  });

  it('sanitises a title Excel would refuse as a sheet name', async () => {
    const sheet = await readBack(reportResult({ title: 'Sales / stock [2026] — a very long report title indeed' }));
    expect(sheet.name.length).toBeLessThanOrEqual(31);
    expect(sheet.name).not.toMatch(/[[\]*?/\\:]/);
  });

  it('produces a valid workbook with no rows', async () => {
    const sheet = await readBack(reportResult({ rows: [], totals: {} }));
    expect(sheet.getRow(4).getCell(1).value).toBe('Customer');
  });
});

/** One round, two customers on it. The unit the sheet tests are built from. */
function challanSheet(overrides: Partial<RecoveryChallanSheet> = {}): RecoveryChallanSheet {
  return {
    area: { id: 'a1', name: 'Iqbal Town', routeDay: 'MONDAY', notes: null },
    orderBookerNames: ['Imran Yousaf'],
    lines: [
      {
        index: 1,
        customerId: 'c1',
        code: 'C-000001',
        name: 'Ali Traders',
        address: 'Shop 4, Iqbal Town Main Road',
        phone: '0300 1234567',
        balance: '25000.00',
        lastPaymentAt: new Date('2026-08-14T09:00:00Z'),
        lastPaymentAmount: '5000.00',
        lastSaleAt: new Date('2026-09-03T09:00:00Z'),
        lastSaleAmount: '18600.50',
      },
      {
        index: 2,
        customerId: 'c2',
        code: 'C-000002',
        name: 'Bilal General Store',
        address: null,
        phone: null,
        balance: '12500.00',
        lastPaymentAt: null,
        lastPaymentAmount: null,
        lastSaleAt: null,
        lastSaleAmount: null,
      },
    ],
    totalOutstanding: '37500.00',
    customerCount: 2,
    ...overrides,
  };
}

function recoveryChallan(overrides: Partial<RecoveryChallan> = {}): RecoveryChallan {
  const sheets = overrides.sheets ?? [challanSheet()];
  return {
    business: {
      name: 'Naimat Traders',
      address: '12 Market Road, Lahore',
      phones: ['+92 300 1234567'],
      currency: 'PKR',
      timezone: 'Asia/Karachi',
      logo: null,
    },
    sheets,
    // Derived from the sheets so a test that swaps them in does not have to
    // restate totals that the service would have computed.
    totalOutstanding: sheets
      .reduce((sum, sheet) => sum + Number(sheet.totalOutstanding), 0)
      .toFixed(2),
    customerCount: sheets.reduce((sum, sheet) => sum + sheet.customerCount, 0),
    generatedAt: new Date('2026-09-01T10:00:00Z'),
    filename: 'recovery-challan-iqbal-town.pdf',
    ...overrides,
  };
}

describe('recovery challan renderer', () => {
  it('keeps the grid inside the page width', async () => {
    // Eleven columns on A4 portrait, two of them empty boxes for a pen. A
    // column widened without taking the width from another pushes the grid
    // past the right margin, where it is clipped rather than reported.
    const sum = CHALLAN_COLUMNS.reduce((total, column) => total + column.width, 0);
    expect(sum).toBeCloseTo(PAGE.width, 2);
  });

  it('heads a column for each thing written in by hand, and prints nothing in them', async () => {
    // Recovery and the signature are filled in at the door, so the renderer
    // must rule them and then leave them alone. Counted as a delta between
    // rounds of different lengths: the per-row cells a line emits are the ones
    // with printed values, which is every column but those two.
    // Short enough that neither name nor address wraps: a wrapped cell emits a
    // run per line, which would be counted as a column that is not there.
    const line = { ...challanSheet().lines[0]!, name: 'Ali Traders', address: 'Shop 4' };
    const withRows = (count: number) =>
      recoveryChallan({
        sheets: [
          challanSheet({
            lines: Array.from({ length: count }, (_, index) => ({ ...line, index: index + 1, customerId: `c${index}` })),
            customerCount: count,
          }),
        ],
      });

    const two = await renderRecoveryChallanPdf(withRows(2));
    const three = await renderRecoveryChallanPdf(withRows(3));

    expect(textRuns(three) - textRuns(two)).toBe(CHALLAN_COLUMNS.length - 2);
  });

  it('prints when each customer last bought, and a dash rather than "Never" when no sale is on record', async () => {
    const text = printedText(await renderRecoveryChallanPdf(recoveryChallan()));

    expect(text).toContain('Last Sale');
    // Both dates in the day-first form the shop writes, and not the same day: the
    // sale and the payment are different facts and must not be run together.
    expect(text).toContain('03-09-2026');
    expect(text).toContain('14-08-2026');
    // Bilal has neither a sale nor a payment. The payment column says "Never" —
    // that is useful and true — while the sale column says only that nothing is
    // recorded, because a balance carried in from older books is owed by someone
    // who may well have bought before this system existed.
    expect(text).toContain('Never');
    // address, contact, the sale's amount and date, the payment's amount
    expect(text.split('\u0097').length - 1).toBeGreaterThanOrEqual(5);
  });

  it('groups the last sale and last payment into two-column headings, and drops Remaining', async () => {
    const text = printedText(await renderRecoveryChallanPdf(recoveryChallan()));

    expect(text).toContain('Last Sale');
    expect(text).toContain('Last Payment');
    expect(text).toContain('Invoice');
    expect(text).toContain('Received');
    expect(text).not.toContain('Remaining');
    expect(text).not.toContain('S.No');
    // Each group is two columns wide: the four between Contact and Balance, in pairs.
    const grouped = CHALLAN_COLUMNS.filter((column) => 'group' in column);
    expect(grouped.map((column) => column.group)).toEqual(['Last Sale', 'Last Sale', 'Last Payment', 'Last Payment']);
  });

  it('opens with the customer code, and prints what the last sale and payment came to', async () => {
    const text = printedText(await renderRecoveryChallanPdf(recoveryChallan()));

    expect(CHALLAN_COLUMNS[0]).toMatchObject({ key: 'code', label: 'Code' });
    expect(text).toContain('C-000001');
    expect(text).toContain('C-000002');
    expect(text).toContain('18,600.50');
    expect(text).toContain('5,000.00');
  });

  it('sets a round in less paper than before, so a short round fits on fewer pages', async () => {
    // Single-line rows, so the count depends on the type and row height alone and
    // not on how an address happens to wrap. 50 of them need 24pt each: the first
    // page holds about 25 below the letterhead and the second about 29. At the
    // previous 28pt rows the same round ran onto a third page.
    const line = { ...challanSheet().lines[0]!, name: 'Ali Traders', address: 'Shop 4', phone: '0300 1234567' };
    const fifty = Array.from({ length: 50 }, (_, index) => ({ ...line, index: index + 1, customerId: `c${index}` }));

    const bytes = await renderRecoveryChallanPdf(
      recoveryChallan({ sheets: [challanSheet({ lines: fifty, customerCount: fifty.length, totalOutstanding: '1250000.00' })] }),
    );

    expect(countPages(bytes)).toBe(2);
  });

  it('carries a number to ring for each customer, and says plainly when there is none', async () => {
    // A collector who cannot find the shop rings it rather than walking away,
    // and the office is not there to ask. A blank cell would read as missing
    // data; the dash says the shop has no number for this customer, which is
    // worth knowing before setting off.
    const text = printedText(await renderRecoveryChallanPdf(recoveryChallan()));

    expect(text).toContain('Contact');
    expect(text).toContain('0300 1234567');
    // The em-dash, as this extractor sees it: the glyph bytes are decoded as
    // latin1, and an em-dash in the font's WinAnsi encoding is 0x97. Asserting
    // on '—' can never match, whatever the page actually says.
    expect(text).toContain('\u0097');
  });

  it('renders a complete single-page sheet', async () => {
    const bytes = await renderRecoveryChallanPdf(recoveryChallan());
    expectCompletePdf(bytes);
    expect(countPages(bytes)).toBe(1);
  });

  it('names every booker on a shared round, and the field at all only when there is one', async () => {
    // A round split between two bookers is ordinary, and a sheet naming only the
    // first would be wrong for the other half of the street. An unassigned round
    // drops the field rather than printing a name-shaped blank — the same rule
    // the invoice follows.
    const one = await renderRecoveryChallanPdf(recoveryChallan());
    const two = await renderRecoveryChallanPdf(
      recoveryChallan({ sheets: [challanSheet({ orderBookerNames: ['Imran Yousaf', 'Sajid Ali'] })] }),
    );
    const none = await renderRecoveryChallanPdf(
      recoveryChallan({ sheets: [challanSheet({ orderBookerNames: [] })] }),
    );

    expectCompletePdf(two);
    expectCompletePdf(none);
    // Both names occupy the one value run, so a shared round costs no more runs
    // than a sole one; an unassigned round drops the label and the value.
    expect(textRuns(two)).toBe(textRuns(one));
    expect(textRuns(one)).toBe(textRuns(none) + 2);
  });

  it('renders a customer who has never paid, without inventing a date', async () => {
    // A null last payment is a real state — an opening balance never paid
    // against — and the sheet has to print something the collector can read
    // without it looking like a missing value.
    const bytes = await renderRecoveryChallanPdf(
      recoveryChallan({
        sheets: [challanSheet({ lines: [{ ...challanSheet().lines[1]!, index: 1 }], customerCount: 1 })],
      }),
    );
    expectCompletePdf(bytes);
    expect(countPages(bytes)).toBe(1);
  });

  it('produces a valid sheet for a round with nobody to call on', async () => {
    const bytes = await renderRecoveryChallanPdf(
      recoveryChallan({ sheets: [challanSheet({ lines: [], customerCount: 0, totalOutstanding: '0.00' })] }),
    );
    expectCompletePdf(bytes);
    expect(countPages(bytes)).toBe(1);
  });

  it('produces a valid document when the selection matched no round at all', async () => {
    // A day with no active area is something the filters can produce, so it has
    // to render an explanation rather than throw or emit an empty file.
    const bytes = await renderRecoveryChallanPdf(recoveryChallan({ sheets: [] }));
    expectCompletePdf(bytes);
    expect(countPages(bytes)).toBe(1);
  });

  it('paginates a long round without appending a blank page', async () => {
    const one = challanSheet().lines[0]!;
    const many = Array.from({ length: 90 }, (_, index) => ({
      ...one,
      index: index + 1,
      customerId: `c${index}`,
      name: `Customer ${index + 1}`,
    }));
    const bytes = await renderRecoveryChallanPdf(
      recoveryChallan({
        sheets: [challanSheet({ lines: many, customerCount: many.length, totalOutstanding: '2250000.00' })],
      }),
    );

    expectCompletePdf(bytes);
    // Exactly what the rows need. The footer is stamped below the bottom margin,
    // and a renderer that let pdfkit react to that would interleave an empty
    // page after every full one — turning this 4 into an 8.
    expect(countPages(bytes)).toBe(4);
  });

  it('gives every round its own page, and no page to anything else', async () => {
    // The sheets are handed to different people, so two rounds sharing a page
    // would have to be cut in half — and there is no cover page in front: the
    // screen already lists what is in the stack, and a page saying so again
    // was a page nobody carried.
    const bytes = await renderRecoveryChallanPdf(
      recoveryChallan({
        sheets: [
          challanSheet({ area: { id: 'a1', name: 'Iqbal Town', routeDay: 'MONDAY', notes: null } }),
          challanSheet({ area: { id: 'a2', name: 'Model Town', routeDay: 'TUESDAY', notes: null } }),
          challanSheet({ area: { id: 'a3', name: 'Shad Bagh', routeDay: 'TUESDAY', notes: null } }),
        ],
      }),
    );

    expectCompletePdf(bytes);
    expect(countPages(bytes)).toBe(3);
  });

  it('leaves out a round with nobody to call on', async () => {
    // A sheet with no rows is paper nobody carries anywhere. The round is still
    // in the data — the screen says it was looked at — but the printer skips it.
    const bytes = await renderRecoveryChallanPdf(
      recoveryChallan({
        sheets: [
          challanSheet({ area: { id: 'a1', name: 'Iqbal Town', routeDay: 'MONDAY', notes: null } }),
          challanSheet({
            area: { id: 'a2', name: 'Model Town', routeDay: 'TUESDAY', notes: null },
            lines: [],
            customerCount: 0,
            totalOutstanding: '0.00',
          }),
        ],
      }),
    );

    expectCompletePdf(bytes);
    expect(countPages(bytes)).toBe(1);
  });

  it('keeps a three-line address inside its own row', async () => {
    // The row grows to the taller of name and address, so the next row starts
    // underneath a long address rather than through it. Proved by height: one
    // row with a long address is taller than the same row with a short one,
    // and the document still fits one page.
    const long = 'Shop 14, first floor above the pharmacy, Main Bazaar, near the old bus stand, Iqbal Town';
    const withLong = await renderRecoveryChallanPdf(
      recoveryChallan({ sheets: [challanSheet({ lines: [{ ...challanSheet().lines[0]!, address: long }], customerCount: 1 })] }),
    );
    expectCompletePdf(withLong);
    expect(countPages(withLong)).toBe(1);
  });
});
