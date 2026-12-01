import { createCanvas, loadImage } from '@napi-rs/canvas';
import { describe, expect, it } from 'vitest';
import { drawnImages, placedText, printedText } from '../helpers/pdf-content.js';
import { headingRow, loadSheet, textAbove as above } from '../helpers/spreadsheet.js';
import { formatDateTime } from '../../src/modules/documents/format.js';
import { imageKind, imageSize, printableLogo } from '../../src/modules/documents/logo.js';
import { countPages } from '../../src/modules/documents/pdf.js';
import { columnWidths, renderReportPdf } from '../../src/modules/documents/report-pdf.js';
import type { ReportLetterhead } from '../../src/modules/documents/report-pdf.js';
import { renderReportExcel } from '../../src/modules/documents/report-excel.js';
import { urduPicture } from '../../src/modules/documents/urdu-text.js';
import type { ReportColumn, ReportResult } from '../../src/modules/reports/report.service.js';

/**
 * The report exports — the PDF and the spreadsheet behind every Print, PDF and Excel button on
 * the reports and the payment log — with the shop's letterhead, long text, Urdu and wide tables.
 */

/** A small picture in the given format, as a logo upload would be. */
function picture(format: 'image/png' | 'image/jpeg' | 'image/webp', width = 60, height = 24): Buffer {
  const canvas = createCanvas(width, height);
  const g = canvas.getContext('2d');
  g.fillStyle = '#0B6E4F';
  g.fillRect(0, 0, width, height);
  return format === 'image/png' ? canvas.toBuffer('image/png') : canvas.toBuffer(format);
}

const shop: ReportLetterhead = {
  name: 'Hassan Wholesale',
  address: '12 Market Road, Lahore',
  phones: ['+92 300 1234567', '+92 42 35700001'],
  logo: null,
};

const LONG_NAME = 'Al-Madina General Store & Wholesale Kiryana Merchants (Main Bazar Branch) Sheikhupura';
const LONG_ADDRESS = 'Shop No. 14-B, Ghalla Mandi, Near Jamia Masjid Noor, Main Faisalabad Road, Sheikhupura';
const URDU_NAME = 'حاجی محمد اسلم کریانہ سٹور';

const OUTSTANDING: ReportColumn[] = [
  { key: 'customer', header: 'Customer', format: 'text' },
  { key: 'phone', header: 'Phone', format: 'text' },
  { key: 'address', header: 'Address', format: 'text' },
  { key: 'route', header: 'Route', format: 'text' },
  { key: 'creditLimit', header: 'Credit limit', format: 'money' },
  { key: 'balance', header: 'Outstanding', format: 'money', total: true },
  { key: 'lastMovementAt', header: 'Last movement', format: 'datetime' },
];

function customer(overrides: Record<string, string | null> = {}): Record<string, string | null> {
  return {
    customer: 'Next customer',
    phone: '0300 1234567',
    address: 'Saddar',
    route: 'Saddar',
    creditLimit: '50000.00',
    balance: '1234567.75',
    lastMovementAt: '2026-09-01T09:30:00.000Z',
    ...overrides,
  };
}

function outstanding(overrides: Partial<ReportResult> = {}): ReportResult {
  return {
    key: 'credit-customers',
    title: 'Customer outstanding',
    description: 'What each customer owes, with their credit limit and when the balance last moved.',
    filters: ['search'],
    columns: OUTSTANDING,
    rows: [customer({ customer: LONG_NAME, address: LONG_ADDRESS, route: 'Sheikhupura Road / Ghalla Mandi' }), customer()],
    totals: { balance: '2469135.50' },
    rangeLabel: 'All dates',
    currency: 'PKR',
    timezone: 'Asia/Karachi',
    generatedAt: new Date('2026-09-01T10:00:00Z'),
    truncated: false,
    ...overrides,
  };
}

const manyCustomers = () => Array.from({ length: 80 }, (_, index) => customer({ customer: `Customer ${index + 1}` }));

describe('the report letterhead', () => {
  it('heads the first page with the shop’s own name and contact, from Business settings', async () => {
    const text = printedText(await renderReportPdf(outstanding(), shop));
    expect(text).toContain('Hassan Wholesale');
    expect(text).toContain('12 Market Road, Lahore');
    expect(text).toContain('+92 300 1234567');
    expect(text).not.toContain('Naimat Traders');
  });

  it('names the shop in the footer of every page', async () => {
    const bytes = await renderReportPdf(outstanding({ rows: manyCustomers() }), shop);
    const pages = countPages(bytes);
    expect(pages).toBeGreaterThan(1);
    const footers = printedText(bytes)
      .split('\n')
      .filter((line) => line.startsWith('Hassan Wholesale · Customer outstanding'));
    expect(footers).toHaveLength(pages);
  });

  it('draws the shop’s logo', async () => {
    expect(drawnImages(await renderReportPdf(outstanding(), { ...shop, logo: picture('image/png') }))).toBe(1);
    expect(drawnImages(await renderReportPdf(outstanding(), shop))).toBe(0);
  });

  it('still prints, without the logo, when the logo cannot be embedded', async () => {
    const bytes = await renderReportPdf(outstanding(), { ...shop, logo: Buffer.from('not a picture') });
    expect(countPages(bytes)).toBe(1);
    expect(printedText(bytes)).toContain('Hassan Wholesale');
  });
});

describe('the report table', () => {
  it('gives a long name a taller row instead of printing it over the next one', async () => {
    const runs = placedText(await renderReportPdf(outstanding(), shop));
    const first = runs.find((run) => run.text.startsWith('Al-Madina'));
    expect(first).toBeDefined();
    // Every line set in the customer column below the heading, top to bottom.
    const column = runs
      .filter((run) => Math.abs(run.x - first!.x) < 0.5 && run.y <= first!.y)
      .sort((a, b) => b.y - a.y);
    expect(column.map((run) => run.text)).toContain('Next customer');
    expect(column.length).toBeGreaterThan(3);
    for (let index = 1; index < column.length; index += 1) {
      expect(column[index - 1]!.y - column[index]!.y).toBeGreaterThanOrEqual(8);
    }
  });

  it('sets every amount whole, on one line', async () => {
    const lines = printedText(await renderReportPdf(outstanding(), shop)).split('\n');
    expect(lines).toContain('1,234,567.75');
    expect(lines).toContain('2,469,135.50');
  });

  it('fits fourteen amounts across the page, every one of them whole', async () => {
    const columns: ReportColumn[] = [
      { key: 'name', header: 'Name', format: 'text' },
      ...Array.from({ length: 14 }, (_, index) => ({ key: `a${index}`, header: `Amount ${index + 1}`, format: 'money' as const })),
    ];
    const row = Object.fromEntries([['name', 'Ali Hassan'], ...columns.slice(1).map((column) => [column.key, '123456.00'])]);
    const bytes = await renderReportPdf(outstanding({ columns, rows: [row], totals: {} }), shop);
    expect(printedText(bytes).split('\n').filter((line) => line === '123,456.00')).toHaveLength(14);
  });

  it('sets an Urdu name by its own shaping, instead of in a font that has no Urdu letters', async () => {
    const bytes = await renderReportPdf(outstanding({ rows: [customer({ customer: URDU_NAME })] }), shop);
    expect(drawnImages(bytes)).toBe(1);
    // Urdu handed to the standard faces comes out as a run of accented Latin letters.
    expect(printedText(bytes)).not.toMatch(/[À-ÿ]/);
  });

  it('repeats the column headings at the top of every page', async () => {
    const bytes = await renderReportPdf(outstanding({ rows: manyCustomers() }), shop);
    const headings = printedText(bytes)
      .split('\n')
      .filter((line) => line === 'CUSTOMER');
    expect(headings).toHaveLength(countPages(bytes));
  });
});

describe('report column widths', () => {
  /** A stand-in for the font: every character the same width. */
  const measure = (text: string, bold: boolean) => text.length * (bold ? 5 : 4.5);
  /** The padding a cell keeps either side of its text. */
  const PAD = 8;
  const column = (key: string, format: ReportColumn['format']): ReportColumn => ({ key, header: key, format });
  const sum = (widths: number[]) => widths.reduce((total, width) => total + width, 0);

  it('gives a figure exactly the room its widest value needs, and the text columns the rest', () => {
    const widths = columnWidths([column('name', 'text'), column('total', 'money')], [['Ali', '1,234.50'], ['Sara', '987,654.00']], 500, measure)!;
    expect(widths[1]).toBeCloseTo(measure('987,654.00', false) + PAD, 5);
    expect(sum(widths)).toBeCloseTo(500, 5);
  });

  it('shares the text room by how much each column holds, so a phone number is not given an address’s width', () => {
    const widths = columnWidths(
      [column('phone', 'text'), column('address', 'text'), column('balance', 'money')],
      [['0300 1234567', LONG_ADDRESS, '1,000.00']],
      700,
      measure,
    )!;
    expect(widths[1]!).toBeGreaterThan(widths[0]! * 2);
    expect(sum(widths)).toBeCloseTo(700, 5);
  });

  it('wraps text rather than narrow a figure, when the page is short of room', () => {
    const widths = columnWidths(
      [column('customer', 'text'), column('address', 'text'), column('balance', 'money')],
      [[LONG_NAME, LONG_ADDRESS, '1,234,567.75']],
      300,
      measure,
    )!;
    expect(widths[2]).toBeCloseTo(measure('1,234,567.75', false) + PAD, 5);
    expect(widths[0]!).toBeLessThan(measure(LONG_NAME, false));
    expect(sum(widths)).toBeCloseTo(300, 5);
  });

  it('answers null when not even the narrowest layout fits, so smaller type can be tried', () => {
    const columns = Array.from({ length: 12 }, (_, index) => column(`amount${index}`, 'money'));
    expect(columnWidths(columns, [columns.map(() => '123,456,789.00')], 400, measure)).toBeNull();
  });

  it('spreads spare room over a table of figures alone, so it still spans the page', () => {
    const widths = columnWidths(
      [column('date', 'date'), column('in', 'money'), column('out', 'money')],
      [['01 Sept 2026', '1,000.00', '20.00']],
      600,
      measure,
    )!;
    expect(sum(widths)).toBeCloseTo(600, 5);
  });
});

describe('the report spreadsheet', () => {
  const readBack = async (result: ReportResult, letterhead: ReportLetterhead = shop) =>
    loadSheet(await renderReportExcel(result, letterhead));

  it('freezes the panes beneath the column headings, wherever the letterhead ends', async () => {
    const sheet = await readBack(outstanding());
    expect(sheet.getRow(headingRow(sheet)).getCell(1).value).toBe('Customer');
    expect(sheet.getRow(headingRow(sheet) + 1).getCell(1).value).toBe(LONG_NAME);
  });

  it('puts the shop’s name and logo above the report, so the file says whose it is', async () => {
    const sheet = await readBack(outstanding(), { ...shop, logo: picture('image/png') });
    expect(sheet.getImages()).toHaveLength(1);
    expect(above(sheet)).toContain('Hassan Wholesale');
    expect(above(sheet)).toContain('12 Market Road, Lahore');
    expect(above(sheet)).not.toContain('Naimat Traders');
  });

  it('leaves the logo out, not the report, when it cannot be embedded', async () => {
    const sheet = await readBack(outstanding(), { ...shop, logo: Buffer.from('not a picture') });
    expect(sheet.getImages()).toHaveLength(0);
    expect(sheet.getRow(headingRow(sheet)).getCell(1).value).toBe('Customer');
  });

  it('writes a time as the shop’s clock showed it, not in UTC', async () => {
    const sheet = await readBack(outstanding());
    const cell = sheet.getRow(headingRow(sheet) + 1).getCell(7);
    // 09:30 UTC is 14:30 in Karachi. A spreadsheet has no time zone, so it holds the clock time.
    expect((cell.value as Date).toISOString()).toBe('2026-09-01T14:30:00.000Z');
  });

  it('says when it was made in the shop’s own time, not as a raw timestamp', async () => {
    const text = above(await readBack(outstanding()));
    expect(text).toContain(`Generated ${formatDateTime(new Date('2026-09-01T10:00:00Z'), 'Asia/Karachi')}`);
    expect(text).not.toContain('2026-09-01T10:00:00');
  });

  it('wraps long text, and sizes each column to what it holds', async () => {
    const sheet = await readBack(outstanding());
    expect(sheet.getRow(headingRow(sheet) + 1).getCell(1).alignment?.wrapText).toBe(true);
    // The address holds far more than the phone number, and is given more room for it.
    expect(sheet.getColumn(3).width!).toBeGreaterThan(sheet.getColumn(2).width!);
    expect(sheet.getColumn(3).width!).toBeLessThanOrEqual(52);
  });

  it('reads an Urdu name from the right', async () => {
    const sheet = await readBack(outstanding({ rows: [customer({ customer: URDU_NAME })] }));
    const cell = sheet.getRow(headingRow(sheet) + 1).getCell(1);
    expect(cell.alignment?.readingOrder).toBe('rtl');
    expect(cell.alignment?.horizontal).toBe('right');
  });
});

describe('Urdu set as a picture', () => {
  /** Whether any stroke reaches the picture's left or right edge, where it would be cut. */
  async function inkAtSides(png: Buffer): Promise<boolean> {
    const image = await loadImage(png);
    const canvas = createCanvas(image.width, image.height);
    const g = canvas.getContext('2d');
    g.drawImage(image, 0, 0);
    const { data } = g.getImageData(0, 0, image.width, image.height);
    for (let y = 0; y < image.height; y += 1) {
      for (const x of [0, image.width - 1]) {
        if ((data[(y * image.width + x) * 4 + 3] ?? 0) > 0) return true;
      }
    }
    return false;
  }

  it('holds every stroke, even where Nastaliq reaches past a word’s ends', async () => {
    // An initial meem sweeps out to the right of where its word begins.
    for (const text of ['مین بازار، نزد جامع مسجد، فیصل آباد', URDU_NAME]) {
      expect(await inkAtSides(urduPicture(text, { size: 8, weight: 400 }, 400, 4).png), text).toBe(false);
    }
  });
});

describe('the logo every document embeds', () => {
  it('leaves a PNG or a JPEG as it is', async () => {
    const png = picture('image/png');
    const jpeg = picture('image/jpeg');
    expect(await printableLogo(png)).toBe(png);
    expect(await printableLogo(jpeg)).toBe(jpeg);
  });

  it('redraws a WebP logo as a PNG of the same size, which pdfkit and Excel can place', async () => {
    const webp = picture('image/webp', 60, 24);
    expect(imageKind(webp)).toBeNull();
    const png = await printableLogo(webp);
    expect(png && imageKind(png)).toBe('png');
    expect(png!.readUInt32BE(16)).toBe(60);
    expect(png!.readUInt32BE(20)).toBe(24);
  });

  it('gives no logo, rather than an error, for bytes that are not a picture', async () => {
    expect(await printableLogo(Buffer.from('not a picture'))).toBeNull();
    expect(await printableLogo(null)).toBeNull();
  });

  it('reads a PNG’s and a JPEG’s size from its header, so the logo is placed at its own proportions', () => {
    expect(imageSize(picture('image/png', 120, 40))).toEqual({ width: 120, height: 40 });
    expect(imageSize(picture('image/jpeg', 90, 30))).toEqual({ width: 90, height: 30 });
    expect(imageSize(Buffer.from('not a picture'))).toBeNull();
  });
});
