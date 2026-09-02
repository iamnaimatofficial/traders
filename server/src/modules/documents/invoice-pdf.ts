import { INK, PAGE, createPdf, paginate, rule, toBuffer, tryImage, type Pdf } from './pdf.js';
import { formatDateTime, formatMoney, formatQuantity } from './format.js';
import type { InvoiceDocument } from './invoice-document.service.js';

/**
 * The invoice PDF template.
 *
 * One template, as the plan requires. It renders an `InvoiceDocument` and
 * nothing else: no database access, no arithmetic on money beyond laying out
 * strings that were computed by the invoice service. That separation is what
 * lets the document be tested by building a DTO and reading the bytes back,
 * without a sale having to exist.
 */

const COLUMNS = {
  index: { x: PAGE.margin, width: 24 },
  item: { x: PAGE.margin + 24, width: 214 },
  quantity: { x: PAGE.margin + 238, width: 76 },
  unitPrice: { x: PAGE.margin + 314, width: 92 },
  lineTotal: { x: PAGE.margin + 406, width: PAGE.width - 406 },
};

const ROW_HEIGHT = 26;

function header(doc: Pdf, document: InvoiceDocument): number {
  const top = PAGE.margin;
  let textLeft = PAGE.margin;

  if (document.business.logo && tryImage(doc, document.business.logo, PAGE.margin, top, [54, 54])) {
    textLeft = PAGE.margin + 66;
  }

  doc.fillColor(INK.text).font('Helvetica-Bold').fontSize(16);
  doc.text(document.business.name, textLeft, top + 2, { width: 300 });

  doc.font('Helvetica').fontSize(8.5).fillColor(INK.muted);
  const identity = [document.business.address, document.business.phone].filter(Boolean).join('\n');
  if (identity) doc.text(identity, textLeft, doc.y + 2, { width: 260 });

  // Right column: the document's own identity.
  const rightX = PAGE.margin + PAGE.width - 200;
  doc.font('Helvetica-Bold').fontSize(18).fillColor(INK.text);
  doc.text('INVOICE', rightX, top, { width: 200, align: 'right' });

  doc.font('Helvetica').fontSize(9).fillColor(INK.muted);
  doc.text(`No. ${document.invoiceNumber}`, rightX, top + 24, { width: 200, align: 'right' });
  doc.text(formatDateTime(document.date, document.business.timezone), rightX, doc.y, {
    width: 200,
    align: 'right',
  });

  if (document.voidLabel) {
    doc.font('Helvetica-Bold').fontSize(11).fillColor(INK.warning);
    doc.text(document.voidLabel, rightX, doc.y + 4, { width: 200, align: 'right' });
  }

  const bottom = Math.max(doc.y, top + 62) + 8;
  rule(doc, bottom);
  return bottom + 14;
}

function billTo(doc: Pdf, document: InvoiceDocument, y: number): number {
  doc.font('Helvetica-Bold').fontSize(8).fillColor(INK.muted);
  doc.text('BILL TO', PAGE.margin, y, { width: 260, characterSpacing: 0.6 });

  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK.text);
  doc.text(document.customer.name, PAGE.margin, doc.y + 2, { width: 260 });

  doc.font('Helvetica').fontSize(9).fillColor(INK.muted);
  const details = [document.customer.phone, document.customer.address, document.customer.typeName]
    .filter(Boolean)
    .join('\n');
  if (details) doc.text(details, PAGE.margin, doc.y + 1, { width: 260 });

  return Math.max(doc.y, y + 54) + 14;
}

function tableHead(doc: Pdf, y: number): number {
  doc.save().fillColor(INK.band).rect(PAGE.margin, y, PAGE.width, 20).fill().restore();

  doc.font('Helvetica-Bold').fontSize(8).fillColor(INK.muted);
  const textY = y + 6.5;
  doc.text('#', COLUMNS.index.x + 4, textY, { width: COLUMNS.index.width, lineBreak: false });
  doc.text('ITEM', COLUMNS.item.x, textY, { width: COLUMNS.item.width, lineBreak: false });
  doc.text('QTY', COLUMNS.quantity.x, textY, { width: COLUMNS.quantity.width, align: 'right', lineBreak: false });
  doc.text('RATE', COLUMNS.unitPrice.x, textY, { width: COLUMNS.unitPrice.width, align: 'right', lineBreak: false });
  doc.text('AMOUNT', COLUMNS.lineTotal.x, textY, {
    width: COLUMNS.lineTotal.width - 4,
    align: 'right',
    lineBreak: false,
  });

  return y + 20;
}

function itemRows(doc: Pdf, document: InvoiceDocument, startY: number): number {
  const limit = doc.page.height - PAGE.margin - 150;
  let y = startY;

  for (const line of document.lines) {
    if (y + ROW_HEIGHT > limit) {
      doc.addPage();
      y = tableHead(doc, PAGE.margin);
    }

    doc.font('Helvetica').fontSize(9).fillColor(INK.text);
    doc.text(String(line.index), COLUMNS.index.x + 4, y + 6, { width: COLUMNS.index.width, lineBreak: false });
    doc.text(line.productName, COLUMNS.item.x, y + 4, { width: COLUMNS.item.width - 8, lineBreak: false, ellipsis: true });

    doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
    doc.text(line.sku, COLUMNS.item.x, y + 15, { width: COLUMNS.item.width - 8, lineBreak: false, ellipsis: true });

    doc.font('Helvetica').fontSize(9).fillColor(INK.text);
    doc.text(`${formatQuantity(line.quantity)} ${line.unit}`, COLUMNS.quantity.x, y + 6, {
      width: COLUMNS.quantity.width,
      align: 'right',
      lineBreak: false,
    });
    doc.text(formatMoney(line.unitPrice), COLUMNS.unitPrice.x, y + 6, {
      width: COLUMNS.unitPrice.width,
      align: 'right',
      lineBreak: false,
    });
    doc.text(formatMoney(line.lineTotal), COLUMNS.lineTotal.x, y + 6, {
      width: COLUMNS.lineTotal.width - 4,
      align: 'right',
      lineBreak: false,
    });

    y += ROW_HEIGHT;
    rule(doc, y);
  }

  return y;
}

function totals(doc: Pdf, document: InvoiceDocument, startY: number): number {
  const currency = document.business.currency;
  const rows: { label: string; value: string; strong?: boolean }[] = [
    { label: 'Subtotal', value: formatMoney(document.subtotal) },
    { label: 'Discount', value: `- ${formatMoney(document.discount)}` },
    { label: `Total (${currency})`, value: formatMoney(document.total), strong: true },
    { label: 'Paid', value: formatMoney(document.paidAmount) },
    { label: 'On credit', value: formatMoney(document.creditAmount) },
  ];

  const labelX = PAGE.margin + PAGE.width - 240;
  const valueX = PAGE.margin + PAGE.width - 120;
  let y = startY + 12;

  // A totals block must never be orphaned from its items — a page whose only
  // content is "Total" reads as a different document.
  if (y + rows.length * 16 + 70 > doc.page.height - PAGE.margin) {
    doc.addPage();
    y = PAGE.margin;
  }

  const blockTop = y;

  for (const row of rows) {
    doc.font(row.strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(row.strong ? 11 : 9);
    doc.fillColor(row.strong ? INK.text : INK.muted);
    doc.text(row.label, labelX, y, { width: 110, align: 'right', lineBreak: false });
    doc.fillColor(INK.text);
    doc.text(row.value, valueX, y, { width: 120, align: 'right', lineBreak: false });
    y += row.strong ? 20 : 15;
    if (row.strong) rule(doc, y - 6, labelX, PAGE.margin + PAGE.width);
  }

  // Amount in words sits beside the figures, not under them: it is the check on
  // the total, and a reader compares the two at a glance.
  doc.font('Helvetica-Bold').fontSize(8).fillColor(INK.muted);
  doc.text('AMOUNT IN WORDS', PAGE.margin, blockTop, { width: 260, characterSpacing: 0.6 });
  doc.font('Helvetica').fontSize(9).fillColor(INK.text);
  doc.text(`${currency} ${document.amountInWords} only`, PAGE.margin, doc.y + 2, { width: 260 });

  doc.font('Helvetica-Bold').fontSize(8).fillColor(INK.muted);
  doc.text('CUSTOMER BALANCE', PAGE.margin, doc.y + 10, { width: 260, characterSpacing: 0.6 });
  doc.font('Helvetica').fontSize(9).fillColor(INK.text);
  doc.text(`${currency} ${formatMoney(document.customerBalance)}`, PAGE.margin, doc.y + 2, { width: 260 });

  return Math.max(y, doc.y) + 12;
}

function closing(doc: Pdf, document: InvoiceDocument, startY: number): void {
  let y = startY;

  if (document.notes) {
    if (y + 50 > doc.page.height - PAGE.margin) {
      doc.addPage();
      y = PAGE.margin;
    }
    doc.font('Helvetica-Bold').fontSize(8).fillColor(INK.muted);
    doc.text('NOTES', PAGE.margin, y, { width: PAGE.width, characterSpacing: 0.6 });
    doc.font('Helvetica').fontSize(9).fillColor(INK.text);
    doc.text(document.notes, PAGE.margin, doc.y + 2, { width: PAGE.width });
    y = doc.y + 10;
  }

  doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
  doc.text(`Prepared by ${document.preparedBy}`, PAGE.margin, y, { width: PAGE.width });
}

export async function renderInvoicePdf(document: InvoiceDocument): Promise<Buffer> {
  const doc = createPdf(`Invoice ${document.invoiceNumber}`, document.business.name);

  let y = header(doc, document);
  y = billTo(doc, document, y);
  y = tableHead(doc, y);
  y = itemRows(doc, document, y);
  y = totals(doc, document, y);
  closing(doc, document, y);

  paginate(
    doc,
    `${document.business.name} · Generated ${formatDateTime(document.generatedAt, document.business.timezone)}`,
  );

  return toBuffer(doc);
}
