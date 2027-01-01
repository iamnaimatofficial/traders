import { ICON, INK, PAGE, PRINT, createPdf, drawIcon, paginate, toBuffer, tryImage, watermark, type Pdf } from './pdf.js';
import { formatDate, formatDateTime, formatMoney, formatQuantity } from './format.js';
import type { InvoiceDocument, InvoiceDocumentBusiness } from './invoice-document.service.js';
import { heightOfText, placeText, type TextStyle } from './pdf-text.js';
import { URDU } from './urdu-text.js';

/**
 * The invoice PDF template.
 *
 * One template, as the plan requires. It renders an `InvoiceDocument` and
 * nothing else: no database access, no arithmetic on money beyond laying out
 * strings that were computed by the document service. That separation is what
 * lets the document be tested by building a DTO and reading the bytes back,
 * without a sale having to exist.
 *
 * The layout follows the sales invoice this trade already uses: a boxed
 * letterhead with "Sales Invoice" at the right, the customer and invoice facts
 * beneath it, a fully ruled items grid with a total row, then the standing
 * note beside a balance box (this invoice, previous balance, total, cash
 * received, balance due), the amount in words, and two signature lines.
 *
 * Every piece of text is placed with an explicit `y` inside the printable page.
 * The shared `paginate` helper uses the same footer reservation as the Recovery
 * Challan, so page numbering never needs to write below PDFKit's bottom limit.
 */

const LEFT = PAGE.margin;
const RIGHT = PAGE.margin + PAGE.width;

/**
 * Items grid. Widths sum to the usable page width (511.28pt on A4).
 *
 * The product code column stays removed: it repeats what the description
 * already says for anyone reading the paper.
 *
 * Discount is per line again. Without it the grid does not explain itself —
 * Qty × Rate does not equal Amount on any discounted line, and a customer
 * checking the arithmetic finds a gap the paper never accounts for. The summary
 * box still reports the invoice-level discount; this column is the per-line
 * money, and its 52pt comes back out of Description rather than off the page.
 *
 * Description keeps the rest and stays the widest column by far, because a long
 * product name is the common case in this trade, not the exception.
 *
 * Exported only so a test can assert the widths still sum to the usable width.
 * That invariant fails silently — a column added without taking width from
 * another pushes the grid past the right margin, where it is simply clipped, and
 * nothing throws.
 */
export const COLUMNS = [
  { key: 'index', label: '#', width: 22, align: 'right' },
  { key: 'productName', label: 'Description', width: 229.28, align: 'left' },
  { key: 'quantity', label: 'Qty', width: 48, align: 'right' },
  { key: 'unit', label: 'Unit', width: 44, align: 'left' },
  { key: 'unitPrice', label: 'Rate', width: 56, align: 'right' },
  { key: 'discount', label: 'Discount', width: 52, align: 'right' },
  { key: 'lineTotal', label: 'Amount', width: 60, align: 'right' },
] as const;

type ColumnKey = (typeof COLUMNS)[number]['key'];

/** Left edge of each column, then the right edge of the table. */
const COLUMN_X: number[] = COLUMNS.reduce<number[]>((edges, column) => {
  const last = edges[edges.length - 1] ?? LEFT;
  return [...edges, last + column.width];
}, [LEFT]);

const HEAD_HEIGHT = 20;
const ROW_HEIGHT = 20;
const CELL_PAD = 4;

/** Letterhead contact icons: the address pin and the phone handset. */
const CONTACT_ICON = 7.5;
const CONTACT_ICON_GAP = 4;

const SUMMARY_WIDTH = 210;
const SUMMARY_ROW = 16;
/** Blank paper between the invoice block and the running-balance block. */
const SUMMARY_GAP = 8;


export function line(
  doc: Pdf,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width: number = PRINT.tableRuleWidth,
): void {
  doc.save().lineWidth(width).strokeColor(PRINT.black).moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
}

function box(doc: Pdf, x: number, y: number, width: number, height: number): void {
  doc.save().lineWidth(PRINT.outerRuleWidth).strokeColor(PRINT.black).rect(x, y, width, height).stroke().restore();
}

/** White bands keep small invoice text crisp on low-cost office printers. */
function band(doc: Pdf, x: number, y: number, width: number, height: number): void {
  doc.save().fillColor(PRINT.white).rect(x, y, width, height).fill().restore();
}

/** Text width available inside a column, once its padding is removed. */
function innerWidth(key: ColumnKey): number {
  const column = COLUMNS.find((entry) => entry.key === key);
  return column ? column.width - CELL_PAD * 2 : 0;
}

/**
 * One grid cell's text.
 *
 * `wrap` decides between the two behaviours the grid needs. Figures and codes
 * are single-line and clipped with an ellipsis — a rate that wrapped would be
 * unreadable. The description wraps instead, because a truncated product name
 * can name the wrong product, which is the one thing an invoice may not do.
 */
function cell(doc: Pdf, key: ColumnKey, text: string, y: number, wrap = false, maxHeight?: number): void {
  const index = COLUMNS.findIndex((column) => column.key === key);
  const column = COLUMNS[index];
  const x = COLUMN_X[index];
  if (!column || x === undefined) return;
  if (URDU.test(text)) {
    placeText(doc, text, ROW_TEXT, x + CELL_PAD, y, { width: column.width - CELL_PAD * 2, align: column.align });
    return;
  }
  doc.text(text, x + CELL_PAD, y, {
    width: column.width - CELL_PAD * 2,
    align: column.align,
    lineBreak: wrap,
    ellipsis: !wrap,
    // Bounds a wrapped cell to its row. Without it a name longer than the row
    // cap keeps wrapping past the rules that are supposed to enclose it, and
    // pdfkit adds pages for the overflow — the grid and its contents diverge.
    ...(maxHeight === undefined ? {} : { height: maxHeight }),
  });
}

/** The boxed letterhead, with the document's name at the right. Returns the y below it. */
export function letterhead(doc: Pdf, document: { business: InvoiceDocumentBusiness; voidLabel: string | null }, title: string): number {
  const top = PAGE.margin;
  const pad = 8;
  const titleWidth = 150;
  const titleX = RIGHT - titleWidth;
  let textLeft = LEFT + pad;

  if (document.business.logo && tryImage(doc, document.business.logo, LEFT + pad, top + pad, [46, 46])) {
    textLeft = LEFT + pad + 56;
  }

  const textWidth = titleX - textLeft - pad;
  placeText(doc, document.business.name, { font: 'Helvetica-Bold', size: 15, color: INK.text }, textLeft, top + pad, { width: textWidth });

  doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
  // Numbers only, joined on one line — the names a shop gives its lines are for
  // the settings screen, and printing them would push the list past the width
  // available beside the logo.
  const phones = document.business.phones;
  const contact: { icon: string; text: string }[] = [];
  if (document.business.address) contact.push({ icon: ICON.pin, text: document.business.address });
  if (phones.length > 0) contact.push({ icon: ICON.phone, text: phones.join('  ·  ') });

  let contactY = doc.y + 3;
  for (const row of contact) {
    // The icon replaces the words "Address" and "Phone". It is drawn rather
    // than typed: pdfkit's standard fonts have no pin or handset glyph.
    drawIcon(doc, row.icon, textLeft, contactY + 0.6, CONTACT_ICON, INK.muted);
    placeText(doc, row.text, { font: 'Helvetica', size: 8, color: INK.muted }, textLeft + CONTACT_ICON + CONTACT_ICON_GAP, contactY, {
      width: textWidth - CONTACT_ICON - CONTACT_ICON_GAP,
    });
    // `doc.y` has advanced past however many lines the value wrapped onto, so a
    // long address pushes the phone row down rather than printing over it.
    contactY = doc.y + 1.5;
  }

  const bottom = Math.max(doc.y, top + pad + 46) + pad;
  const height = bottom - top;

  box(doc, LEFT, top, PAGE.width, height);
  line(doc, titleX, top, titleX, bottom, PRINT.outerRuleWidth);

  // The document's own name sits in its own cell, as it does on the paper form.
  doc.font('Helvetica-Bold').fontSize(13).fillColor(INK.text);
  const titleY = top + height / 2 - (document.voidLabel ? 15 : 7);
  doc.text(title, titleX, titleY, { width: titleWidth, align: 'center', lineBreak: false });

  if (document.voidLabel) {
    doc.font('Helvetica-Bold').fontSize(10).fillColor(INK.warning);
    doc.text(document.voidLabel, titleX, titleY + 18, { width: titleWidth, align: 'center', lineBreak: false });
  }

  return bottom + 10;
}

export interface Fact {
  label: string;
  value: string;
  strong?: boolean;
}

/** A label/value column. Values wrap; the row advances by whichever is taller. */
export function facts(doc: Pdf, rows: Fact[], x: number, y: number, width: number, labelWidth: number): number {
  let cursor = y;
  for (const row of rows) {
    doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
    doc.text(row.label, x, cursor + (row.strong ? 1 : 0), { width: labelWidth, lineBreak: false });

    const style: TextStyle = { font: row.strong ? 'Helvetica-Bold' : 'Helvetica', size: row.strong ? 9.5 : 8.5, color: INK.text };
    placeText(doc, row.value, style, x + labelWidth, cursor, { width: width - labelWidth });

    cursor = Math.max(doc.y + 1, cursor + 14);
  }
  return cursor;
}

function parties(doc: Pdf, document: InvoiceDocument, y: number): number {
  const rightWidth = 200;
  const rightX = RIGHT - rightWidth;

  const customer: Fact[] = [
    { label: 'Customer', value: document.customer.name, strong: true },
    { label: 'Customer ID', value: document.customer.code },
    ...(document.customer.phone ? [{ label: 'Phone', value: document.customer.phone }] : []),
    ...(document.customer.address ? [{ label: 'Address', value: document.customer.address }] : []),
    { label: 'Type', value: document.customer.typeName },
  ];

  const invoice: Fact[] = [
    { label: 'Invoice #', value: document.invoiceNumber, strong: true },
    { label: 'Invoice Date', value: formatDate(document.date, document.business.timezone) },
    { label: 'Prepared by', value: document.preparedBy },
    // Absent when the sale was not booked on a round. The line disappears
    // rather than printing a placeholder — spreading the block's rows the same
    // way the optional phone and address above already do.
    ...(document.orderBookerName ? [{ label: 'Order Booker', value: document.orderBookerName }] : []),
  ];

  const leftBottom = facts(doc, customer, LEFT, y, rightX - LEFT - 16, 56);
  const rightBottom = facts(doc, invoice, rightX, y, rightWidth, 62);
  return Math.max(leftBottom, rightBottom) + 8;
}

function tableHead(doc: Pdf, y: number): number {
  band(doc, LEFT, y, PAGE.width, HEAD_HEIGHT);
  line(doc, LEFT, y, RIGHT, y, PRINT.outerRuleWidth);
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(INK.text);
  for (const column of COLUMNS) cell(doc, column.key, column.label, y + 6);
  line(doc, LEFT, y + HEAD_HEIGHT, RIGHT, y + HEAD_HEIGHT, PRINT.outerRuleWidth);
  return y + HEAD_HEIGHT;
}

/** Closes the grid on a page: the column rules from the head down to `bottom`. */
function columnRules(doc: Pdf, top: number, bottom: number): void {
  for (const x of COLUMN_X) line(doc, x, top, x, bottom);
}

/** The face of the item rows. */
const ROW_TEXT: TextStyle = { font: 'Helvetica', size: 8, color: INK.text };
const CODE_SIZE = 6.5;

/** The width kept for a product's code beside a name in Urdu, never more than a third of the column. */
function codeRoom(doc: Pdf, sku: string): number {
  if (!sku) return 0;
  return Math.min(doc.font('Helvetica').fontSize(CODE_SIZE).widthOfString(sku) + 6, innerWidth('productName') / 3);
}

/**
 * The description cell: the product name, and the line's code beside it when
 * the shop prints codes.
 *
 * One continued run rather than two lines. A code on its own line adds about
 * 8pt to every row, which on a forty-line invoice is a third sheet of paper
 * for something that fits in the space already there. The code is set smaller
 * and muted, behind a middot, so it reads as an annotation on the name rather
 * than as part of it.
 */
function descriptionCell(doc: Pdf, name: string, sku: string, y: number, maxHeight: number): void {
  const index = COLUMNS.findIndex((column) => column.key === 'productName');
  const column = COLUMNS[index];
  const x = COLUMN_X[index];
  if (!column || x === undefined) return;

  const width = column.width - CELL_PAD * 2;
  if (URDU.test(name)) {
    // Urdu reads from the right, so the code goes at the other end of the line.
    const room = codeRoom(doc, sku);
    placeText(doc, name, ROW_TEXT, x + CELL_PAD + room, y, { width: width - room, urdu: 'right' });
    if (sku) doc.font('Helvetica').fontSize(CODE_SIZE).fillColor(INK.muted).text(sku, x + CELL_PAD, y + 1, { width: room, lineBreak: false, ellipsis: true });
    doc.font('Helvetica').fontSize(8).fillColor(INK.text);
    return;
  }
  const options = { width, align: column.align, lineBreak: true, height: maxHeight };

  doc.font('Helvetica').fontSize(8).fillColor(INK.text);
  if (!sku) {
    doc.text(name, x + CELL_PAD, y, options);
    return;
  }

  doc.text(name, x + CELL_PAD, y, { ...options, continued: true });
  doc.font('Helvetica').fontSize(6.5).fillColor(INK.muted);
  doc.text(`  · ${sku}`, { continued: false });
  // Restored for the columns that follow, which expect the row's own face.
  doc.font('Helvetica').fontSize(8).fillColor(INK.text);
}

/**
 * A line's discount, or a dash when there is none.
 *
 * Most lines in this trade carry no discount, and a column reading `0.00` down
 * every row is noise that makes the two lines that *were* discounted harder to
 * find, not easier. The dash says "nothing taken off here" in one glyph.
 *
 * Compared as a number rather than against the string "0": the value arrives as
 * a decimal string, and `0`, `0.00` and `0.000` are all the same fact.
 */
function discountCell(amount: string): string {
  return Number(amount) === 0 ? '—' : formatMoney(amount);
}

function items(doc: Pdf, document: InvoiceDocument, startY: number): number {
  const limit = doc.page.height - PAGE.margin - PRINT.footerReserve;
  let top = startY;
  let y = tableHead(doc, top);

  const breakPage = () => {
    columnRules(doc, top, y);
    doc.addPage();
    top = PAGE.margin;
    y = tableHead(doc, top);
  };

  // A row is as tall as its description needs. The ceiling is what one empty
  // page can hold, so a pathologically long name cannot ask for a row that
  // would never fit and loop the pagination.
  const maxRowHeight = limit - PAGE.margin - HEAD_HEIGHT - ROW_HEIGHT;

  for (const item of document.lines) {
    doc.font('Helvetica').fontSize(8).fillColor(INK.text);

    // Blank when the shop has the setting off, or when a product genuinely has
    // no code — a bare middot with nothing after it would read as a missing
    // value rather than as a product that was never coded.
    const sku = document.business.showSku && item.sku ? item.sku : '';

    // Measured with the row's own font already selected — `heightOfString`
    // answers for whatever font is current, not for the one used later.
    // The code is measured at the name’s size even though it prints smaller,
    // so a row that is about to wrap is over-estimated rather than clipped.
    const described = sku ? `${item.productName}  · ${sku}` : item.productName;
    const nameHeight = URDU.test(item.productName)
      ? heightOfText(doc, item.productName, ROW_TEXT, innerWidth('productName') - codeRoom(doc, sku))
      : doc.heightOfString(described, { width: innerWidth('productName') });
    const unitHeight = URDU.test(item.unit) ? heightOfText(doc, item.unit, ROW_TEXT, innerWidth('unit')) : 0;
    const rowHeight = Math.min(Math.max(ROW_HEIGHT, nameHeight + 10, unitHeight + 10), maxRowHeight);

    if (y + rowHeight > limit) breakPage();
    doc.font('Helvetica').fontSize(8).fillColor(INK.text);

    cell(doc, 'index', String(item.index), y + 6);
    descriptionCell(doc, item.productName, sku, y + 6, rowHeight - 10);
    cell(doc, 'quantity', formatQuantity(item.quantity), y + 6);
    cell(doc, 'unit', item.unit, y + 6);
    cell(doc, 'unitPrice', formatMoney(item.unitPrice), y + 6);
    cell(doc, 'discount', discountCell(item.discount), y + 6);
    cell(doc, 'lineTotal', formatMoney(item.lineTotal), y + 6);


    y += rowHeight;
    line(doc, LEFT, y, RIGHT, y);
  }

  if (document.lines.length === 0) {
    doc.font('Helvetica-Oblique').fontSize(8).fillColor(INK.muted);
    doc.text('No items.', LEFT, y + 6, { width: PAGE.width, align: 'center', lineBreak: false });
    y += ROW_HEIGHT;
    line(doc, LEFT, y, RIGHT, y);
  }

  // The total row is part of the grid, so it is never stranded on a fresh page
  // without the head above it.
  if (y + ROW_HEIGHT > limit) breakPage();
  band(doc, LEFT, y, PAGE.width, ROW_HEIGHT);
  doc.font('Helvetica-Bold').fontSize(8).fillColor(INK.text);
  const count = document.lines.length;
  cell(doc, 'productName', `Total — ${count} ${count === 1 ? 'item' : 'items'}`, y + 6);
  // The column has to foot, or it invites the reader to add it up themselves and
  // find it does not. `itemDiscount` is by definition the sum of the line
  // discounts above — the same figure the summary box reports.
  cell(doc, 'discount', discountCell(document.itemDiscount), y + 6);
  cell(doc, 'lineTotal', formatMoney(document.itemsTotal), y + 6);
  y += ROW_HEIGHT;
  line(doc, LEFT, y, RIGHT, y);

  columnRules(doc, top, y);
  return y;
}

/** One line of the notes, as it is set. */
interface NoteLine {
  text: string;
  style: TextStyle;
  align: 'left' | 'center';
  /** Space above it: more where the second note begins. */
  gap: number;
}

const PANEL_PAD = 8;
/** A little under the rows' 8, so a note of several lines sits comfortably beside the balance box. */
const NOTE_SIZE = 7;

/** The standing note, the line the customer signs against, then the note on this sale. */
function notesOf(document: InvoiceDocument): NoteLine[] {
  const lines: NoteLine[] = [];
  const add = (note: string, style: TextStyle, align: NoteLine['align']) => {
    const first = lines.length > 0 ? 6 : 0;
    note.split(/\r?\n/).forEach((text, index) => lines.push({ text: text || ' ', style, align, gap: index === 0 ? first : 0 }));
  };
  const { note } = document.business;
  // An Urdu note is headed in Urdu, unless whoever wrote it did so already.
  const heading = !note ? '' : !URDU.test(note.split('\n')[0] ?? '') ? 'Note: ' : /^\s*نوٹ/.test(note) ? '' : 'نوٹ: ';
  if (note) add(`${heading}${note}`, { font: 'Helvetica-BoldOblique', size: NOTE_SIZE, color: INK.text }, 'center');
  if (document.notes) add(document.notes, { font: 'Helvetica', size: NOTE_SIZE, color: INK.muted }, 'left');
  return lines;
}

const lineHeight = (doc: Pdf, line: NoteLine, width: number): number => line.gap + heightOfText(doc, line.text, line.style, width - PANEL_PAD * 2);

const panelHeight = (doc: Pdf, lines: NoteLine[], width: number): number =>
  lines.length === 0 ? 0 : lines.reduce((height, line) => height + lineHeight(doc, line, width), PANEL_PAD * 2);

/**
 * The notes on their light panel, beside the balance box, which ends at `boxBottom`. Notes too long
 * for the page go on over the next ones. Returns the y below both.
 */
function notesPanel(doc: Pdf, lines: NoteLine[], top: number, width: number, boxBottom: number): number {
  const limit = doc.page.height - PAGE.margin - PRINT.footerReserve;
  let rest = lines;
  let y = top;
  let bottom = boxBottom;
  while (rest.length > 0) {
    let count = 1;
    while (count < rest.length && y + panelHeight(doc, rest.slice(0, count + 1), width) <= limit) count += 1;
    const here = rest.slice(0, count);
    const height = panelHeight(doc, here, width);
    doc.save().roundedRect(LEFT, y, width, height, 4).fill(INK.panel).restore();
    let lineTop = y + PANEL_PAD;
    for (const line of here) {
      placeText(doc, line.text, line.style, LEFT + PANEL_PAD, lineTop + line.gap, { width: width - PANEL_PAD * 2, align: line.align, urdu: 'right' });
      lineTop += lineHeight(doc, line, width);
    }
    bottom = Math.max(bottom, y + height);
    rest = rest.slice(count);
    if (rest.length > 0) {
      doc.addPage();
      y = PAGE.margin;
      bottom = y;
    }
  }
  return bottom;
}

/**
 * The standing note beside the balance box, then the amount in words.
 *
 * Kept together: a balance box on a page of its own reads as a different
 * document, so the whole block moves to a new page if it would not fit.
 */
function closing(doc: Pdf, document: InvoiceDocument, startY: number): number {
  const summaryX = RIGHT - SUMMARY_WIDTH;
  const leftWidth = summaryX - LEFT - 20;

  /*
   * Two blocks, each closing on its own total.
   *
   * The first answers "what is this delivery worth" and the second "where does
   * the account stand now". Running them together as one seven-row column made
   * the reader work out which lines belonged to which question, and put two
   * bold figures next to each other that mean different things.
   *
   * The running balance no longer prints its own subtotal row: previous balance
   * plus this invoice, before the payment, is an intermediate nobody acts on,
   * and dropping it leaves the block as the three figures a customer checks —
   * what they owed, what they handed over, what is left.
   */
  const groups: Fact[][] = [
    [
      { label: 'Subtotal', value: formatMoney(document.subtotal) },
      // One Discount line rather than a per-line and an invoice-level row. The
      // figure is the sum of both, so subtotal − discount still equals the
      // invoice total; splitting it told the customer nothing they could act on.
      { label: 'Discount', value: formatMoney(document.totalDiscount) },
      { label: 'Invoice Total', value: formatMoney(document.total), strong: true },
    ],
    [
      { label: 'Previous Balance', value: formatMoney(document.previousBalance) },
      { label: 'Payment Received', value: formatMoney(document.paidAmount) },
      { label: 'Outstanding Balance', value: formatMoney(document.balanceDue), strong: true },
    ],
  ];
  const rowCount = groups.reduce((count, group) => count + group.length, 0);
  const summaryHeight = rowCount * SUMMARY_ROW + (groups.length - 1) * SUMMARY_GAP;

  const pieces = notesOf(document);
  const notesHeight = panelHeight(doc, pieces, leftWidth);
  const limit = doc.page.height - PAGE.margin;

  let y = startY + 12;
  if (y + Math.max(summaryHeight, notesHeight) + 60 > limit) {
    doc.addPage();
    y = PAGE.margin;
  }

  // Balance box.
  let cursor = y;
  groups.forEach((group, groupIndex) => {
    for (const row of group) {
      // The rule above a total is what separates it from the figures it sums,
      // and it is drawn before the band so the band's top edge carries it.
      if (row.strong) {
        line(doc, summaryX, cursor, RIGHT, cursor);
        band(doc, summaryX, cursor, SUMMARY_WIDTH, SUMMARY_ROW);
      }
      doc.font(row.strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(8).fillColor(row.strong ? INK.text : INK.muted);
      doc.text(row.label, summaryX + 6, cursor + 4.5, { width: 116, lineBreak: false });
      doc.fillColor(INK.text);
      doc.text(row.value, summaryX + 116, cursor + 4.5, { width: SUMMARY_WIDTH - 122, align: 'right', lineBreak: false });
      cursor += SUMMARY_ROW;
    }
    // A blank band of paper between the groups rather than a rule: the rule
    // above each total already does the dividing, and a second one here would
    // make five lines out of two ideas.
    if (groupIndex < groups.length - 1) cursor += SUMMARY_GAP;
  });
  line(doc, summaryX, cursor, RIGHT, cursor);
  box(doc, summaryX, y, SUMMARY_WIDTH, summaryHeight);

  const bottom = notesPanel(doc, pieces, y, leftWidth, cursor) + 12;

  // Labelled "Amount in Words" rather than by the currency, with the currency
  // spoken inside the words instead. "Rupees: Five Thousand Five Hundred" reads
  // as a second figure the customer has to reconcile; "Amount in Words: Five
  // Thousand Five Hundred Rupees Only" restates the Outstanding Balance printed
  // directly above it, which is the point of the line.
  doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK.text);
  doc.text(`Amount in Words: ${document.amountInWords} Only`, LEFT, bottom, {
    width: PAGE.width,
  });

  return doc.y + 6;
}
/** Two signature rules, pinned to the foot of the last page. */
export function signatures(doc: Pdf, y: number, left = 'Received by'): void {
  const height = 34;
  let bottomLimit = doc.page.height - PAGE.margin;
  let baseY = y;

  // Match the recovery challan's proven new-page behaviour. Carrying the old
  // page's y-coordinate onto a fresh page can push the signature/footer into
  // the bottom margin and make PDFKit append an extra page.
  if (y + height + 14 > bottomLimit) {
    doc.addPage();
    baseY = PAGE.margin;
    bottomLimit = doc.page.height - PAGE.margin;
  }
  const ruleY = Math.max(baseY + height, bottomLimit - height);

  const width = 150;
  const slots: [number, string][] = [
    [LEFT, left],
    [RIGHT - width, 'Authorised signature'],
  ];
  doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
  for (const [x, label] of slots) {
    line(doc, x, ruleY, x + width, ruleY);
    doc.text(label, x, ruleY + 4, { width, align: 'center', lineBreak: false });
  }
}

export async function renderInvoicePdf(document: InvoiceDocument): Promise<Buffer> {
  const doc = createPdf(`Invoice ${document.invoiceNumber}`, document.business.name);

  let y = letterhead(doc, document, 'Sales Invoice');
  y = parties(doc, document, y);
  y = items(doc, document, y);
  y = closing(doc, document, y);
  signatures(doc, y);

  if (document.voidLabel) watermark(doc, document.voidLabel);

  return finish(doc, document);
}

/** Numbers the pages, with the shop's name and when it was made at the foot of each. */
export function finish(doc: Pdf, document: { business: InvoiceDocumentBusiness; generatedAt: Date }): Promise<Buffer> {
  paginate(
    doc,
    `${URDU.test(document.business.name) ? '' : `${document.business.name} · `}Generated ${formatDateTime(document.generatedAt, document.business.timezone)}`,
  );
  return toBuffer(doc);
}
