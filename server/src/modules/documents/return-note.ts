import type { ReturnReason } from '@prisma/client';
import { toDecimal } from '../../utils/numeric.js';
import { getSalesReturn, type SalesReturnView } from '../sales-returns/sales-return.service.js';
import { formatDate, formatMoney, formatQuantity } from './format.js';
import { loadBusiness, type InvoiceDocumentBusiness } from './invoice-document.service.js';
import { facts, finish, letterhead, line, signatures, type Fact } from './invoice-pdf.js';
import {
  currencyMark,
  mm,
  renderSlip,
  slipCustomer,
  slipDate,
  slipItemsHead,
  slipLetterhead,
  slipSignature,
  slipTitle,
  type Art,
  type RenderedSlip,
  type Slip,
  type SlipWidth,
} from './invoice-slip-pdf.js';
import { heightOfText, placeText, type TextStyle } from './pdf-text.js';
import { INK, PAGE, PRINT, createPdf, watermark, type Pdf } from './pdf.js';

/**
 * The return note: what a customer brought back, what they were given for it, and what they
 * owe now. The slip and the A4 print the same document, and take their letterhead, customer
 * block and signature line from the invoice's own, so the shop's papers look alike.
 */

export const REASON_LABELS: Record<ReturnReason, string> = {
  DAMAGED: 'Damaged',
  EXPIRED: 'Expired',
  WRONG_ITEM: 'Wrong item',
  DID_NOT_SELL: 'Did not sell',
  CHANGED_MIND: 'Changed mind',
  OTHER: 'Other',
};

export interface ReturnDocument {
  business: InvoiceDocumentBusiness;
  note: SalesReturnView;
  /** The bill, when every item came from the same one. Otherwise each item names its own. */
  invoiceNumber: string | null;
  /** Printed across a cancelled note, so it cannot be used. */
  voidLabel: string | null;
  generatedAt: Date;
  filename: string;
}

export function returnDocument(business: InvoiceDocumentBusiness, note: SalesReturnView): ReturnDocument {
  const bills = new Set(note.items.map((item) => item.invoiceNumber));
  return {
    business,
    note,
    invoiceNumber: bills.size === 1 ? (note.items[0]?.invoiceNumber ?? null) : null,
    voidLabel: note.status === 'CANCELLED' ? 'CANCELLED' : null,
    generatedAt: new Date(),
    filename: `return-${note.returnNumber}.pdf`,
  };
}

export async function buildReturnDocument(id: string): Promise<ReturnDocument> {
  const [business, note] = await Promise.all([loadBusiness(), getSalesReturn(id)]);
  return returnDocument(business, note);
}

/** A balance as the note says it: what the customer owes, or has paid ahead. */
const balance = (value: string): string => {
  const amount = toDecimal(value);
  return amount.lt(0) ? `${formatMoney(amount.negated().toString())} advance` : formatMoney(value);
};

/** How it was given back, then where the account stands. An account never used has nothing to say. */
function figures({ note }: ReturnDocument): { given: [string, string][]; account: [string, string][] } {
  const given: [string, string][] = [];
  if (toDecimal(note.cashPaid).gt(0)) given.push(['Cash given back', formatMoney(note.cashPaid)]);
  const offBalance = toDecimal(note.offBalance).gt(0);
  if (offBalance) given.push(['Taken off balance', formatMoney(note.offBalance)]);
  const account: [string, string][] =
    offBalance || !toDecimal(note.previousBalance).isZero()
      ? [
          ['Previous Balance', balance(note.previousBalance)],
          ['Balance Now', balance(note.newBalance)],
        ]
      : [];
  return { given, account };
}

// --- The slip ------------------------------------------------------------------------------

function slipLayout(slip: Slip, document: ReturnDocument, art: Art): void {
  const { business, note } = document;
  const body = slip.style(1, 400);
  if (document.voidLabel) {
    slip.bar(`${document.voidLabel}: NOT A VALID RETURN`, '', slip.style(1.02, 800), 'center');
    slip.space(3);
  }

  slipLetterhead(slip, business, art);
  slipTitle(slip, 'Sales Return Note', [
    ['Return #', note.returnNumber],
    ['Date', slipDate(note.date, business.timezone)],
    ...(document.invoiceNumber ? [['For invoice #', document.invoiceNumber] as [string, string]] : []),
    ['Prepared by', note.createdByName],
  ]);
  slipCustomer(slip, { name: note.customerName, code: note.customerCode, phone: note.customerPhone, address: note.customerAddress });

  const indent = slipItemsHead(slip, 'Item returned', note.items.length);
  note.items.forEach((item, position) => {
    if (position > 0) slip.space(1.7);
    const top = slip.y;
    slip.put(String(position + 1), slip.style(1, 700), slip.left, top, indent);
    slip.y += slip.put(item.productName, slip.style(1, 600), slip.left + indent, top, slip.width - indent);
    slip.row(`${formatQuantity(item.quantity)} ${item.unitName} × ${formatMoney(item.unitPrice)}`, formatMoney(item.lineTotal), body, slip.style(1, 700), { indent });
    slip.paragraph(`Reason: ${REASON_LABELS[item.reason]}`, slip.style(0.9, 400), indent);
    if (!document.invoiceNumber && item.invoiceNumber) slip.paragraph(`Bill ${item.invoiceNumber}`, slip.style(0.9, 400), indent);
  });

  const { given, account } = figures(document);
  slip.dashed();
  slip.bar('Return Total', `${currencyMark(business.currency)} ${formatMoney(note.total)}`, slip.style(slip.paper.total, 800));
  slip.space(1.8);
  given.forEach(([label, value], index) => {
    if (index > 0) slip.space(0.45);
    slip.row(label, value, body, body);
  });
  if (account.length > 0) {
    slip.space(1.4);
    slip.line(slip.y, 0.3);
    slip.line(slip.y + mm(0.6), 0.3);
    slip.space(0.9 + 1.1);
    const due = slip.style(slip.paper.due, 800);
    account.forEach(([label, value], index) => slip.row(label, value, index === 0 ? body : due, index === 0 ? body : due, { bottom: true }));
  }

  if (note.notes) {
    slip.dashed();
    slip.paragraph(note.notes, slip.style(0.8, 400, { align: 'center', leading: 1.4 }));
  }
  slipSignature(slip, 'Customer signature');
}

export const renderReturnSlip = (document: ReturnDocument, width: SlipWidth): Promise<RenderedSlip> =>
  renderSlip(document, `Return ${document.note.returnNumber}`, width, (slip, art) => slipLayout(slip, document, art));

// --- A4 ------------------------------------------------------------------------------------

const LEFT = PAGE.margin;
const RIGHT = PAGE.margin + PAGE.width;
const PAD = 4;
const FIGURES_WIDTH = 210;

interface Column {
  label: string;
  width: number;
  align: 'left' | 'right';
  text: (item: SalesReturnView['items'][number], index: number) => string;
}

/** The items' columns. The bill has one only when the items came from different ones. */
function columnsOf(document: ReturnDocument): Column[] {
  const withBill = !document.invoiceNumber && document.note.items.some((item) => item.invoiceNumber);
  const rest: Column[] = [
    ...(withBill ? [{ label: 'Bill', width: 62, align: 'left', text: (item) => item.invoiceNumber ?? 'No bill' } satisfies Column] : []),
    { label: 'Reason', width: 70, align: 'left', text: (item) => REASON_LABELS[item.reason] },
    { label: 'Qty', width: 44, align: 'right', text: (item) => formatQuantity(item.quantity) },
    { label: 'Unit', width: 44, align: 'left', text: (item) => item.unitName },
    { label: 'Rate', width: 56, align: 'right', text: (item) => formatMoney(item.unitPrice) },
    { label: 'Amount', width: 62, align: 'right', text: (item) => formatMoney(item.lineTotal) },
  ];
  const used = 22 + rest.reduce((sum, column) => sum + column.width, 0);
  return [
    { label: '#', width: 22, align: 'right', text: (_item, index) => String(index + 1) },
    { label: 'Description', width: PAGE.width - used, align: 'left', text: (item) => item.productName },
    ...rest,
  ];
}

function itemsGrid(doc: Pdf, document: ReturnDocument, startY: number): number {
  const columns = columnsOf(document);
  const limit = doc.page.height - PAGE.margin - PRINT.footerReserve;
  const head: TextStyle = { font: 'Helvetica-Bold', size: 7.5, color: INK.text };
  const cell: TextStyle = { font: 'Helvetica', size: 8, color: INK.text };
  let top = startY;
  let y = startY;

  const row = (texts: string[], style: TextStyle, height: number) => {
    let x = LEFT;
    columns.forEach((column, index) => {
      placeText(doc, texts[index] ?? '', style, x + PAD, y + 6, { width: column.width - 2 * PAD, align: column.align });
      x += column.width;
    });
    y += height;
    line(doc, LEFT, y, RIGHT, y);
  };
  const open = () => {
    top = y;
    line(doc, LEFT, y, RIGHT, y, PRINT.outerRuleWidth);
    row(columns.map((column) => column.label), head, 20);
  };
  const close = () => {
    let x = LEFT;
    for (const column of [...columns, { width: 0 }]) {
      line(doc, x, top, x, y);
      x += column.width;
    }
  };

  open();
  document.note.items.forEach((item, index) => {
    const texts = columns.map((column) => column.text(item, index));
    // As tall as its longest cell: a product's name is never cut short.
    const height = Math.max(20, ...texts.map((text, at) => heightOfText(doc, text, cell, (columns[at]?.width ?? 0) - 2 * PAD) + 10));
    if (y + height > limit) {
      close();
      doc.addPage();
      y = PAGE.margin;
      open();
    }
    row(texts, cell, height);
  });
  close();
  placeText(doc, 'Rates are what was paid, after discounts.', { font: 'Helvetica', size: 7, color: INK.muted }, LEFT, y + 5, { width: PAGE.width });
  return y + 22;
}

export async function renderReturnPdf(document: ReturnDocument): Promise<Buffer> {
  const { business, note } = document;
  const doc = createPdf(`Return ${note.returnNumber}`, business.name);

  let y = letterhead(doc, document, 'Sales Return Note');
  const customer: Fact[] = [
    { label: 'Customer', value: note.customerName, strong: true },
    { label: 'Customer ID', value: note.customerCode },
    ...(note.customerPhone ? [{ label: 'Phone', value: note.customerPhone }] : []),
    ...(note.customerAddress ? [{ label: 'Address', value: note.customerAddress }] : []),
  ];
  const about: Fact[] = [
    { label: 'Return #', value: note.returnNumber, strong: true },
    { label: 'Return date', value: formatDate(note.date, business.timezone) },
    ...(document.invoiceNumber ? [{ label: 'For invoice #', value: document.invoiceNumber }] : []),
    { label: 'Prepared by', value: note.createdByName },
  ];
  const factsWidth = 200;
  y = Math.max(
    facts(doc, customer, LEFT, y, PAGE.width - factsWidth - 16, 56),
    facts(doc, about, RIGHT - factsWidth, y, factsWidth, 62),
  );
  y = itemsGrid(doc, document, y + 8);

  // The note on the left, the figures on the right, never split over two pages.
  const { given, account } = figures(document);
  const rows: Fact[] = [
    { label: 'Return Total', value: `${currencyMark(business.currency)} ${formatMoney(note.total)}`, strong: true },
    ...given.map(([label, value]) => ({ label, value })),
    ...account.map(([label, value], index) => ({ label, value, strong: index === 1 })),
  ];
  const noteWidth = PAGE.width - FIGURES_WIDTH - 20;
  const noteStyle: TextStyle = { font: 'Helvetica', size: 8, color: INK.text };
  const noteHeight = note.notes ? heightOfText(doc, note.notes, noteStyle, noteWidth) : 0;
  if (y + Math.max(rows.length * 16, noteHeight) > doc.page.height - PAGE.margin - PRINT.footerReserve) {
    doc.addPage();
    y = PAGE.margin;
  }
  if (note.notes) placeText(doc, note.notes, noteStyle, LEFT, y, { width: noteWidth, urdu: 'right' });
  let cursor = y;
  const left = RIGHT - FIGURES_WIDTH;
  for (const row of rows) {
    const style = (color: string): TextStyle => ({ font: row.strong ? 'Helvetica-Bold' : 'Helvetica', size: row.strong ? 9 : 8, color });
    placeText(doc, row.label, style(row.strong ? INK.text : INK.muted), left, cursor + 4, { width: 110 });
    placeText(doc, row.value, style(INK.text), left + 100, cursor + 4, { width: FIGURES_WIDTH - 100, align: 'right' });
    cursor += 16;
    line(doc, left, cursor, RIGHT, cursor);
  }

  signatures(doc, Math.max(cursor, y + noteHeight) + 6, 'Customer signature');
  if (document.voidLabel) watermark(doc, document.voidLabel);
  return finish(doc, document);
}
