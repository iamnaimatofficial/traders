// import { ICON, INK, PAGE, createPdf, drawIcon, paginate, toBuffer, tryImage, type Pdf } from './pdf.js';
// import { formatDateNumeric, formatDateTime, formatMoney } from './format.js';
// import type {
//   RecoveryChallan,
//   RecoveryChallanBusiness,
//   RecoveryChallanLine,
//   RecoveryChallanSheet,
// } from '../recovery/recovery.service.js';

// /**
//  * The recovery challan template.
//  *
//  * A collector's working sheet, not a statement: it is carried, written on, and
//  * signed. Everything about the layout follows from that.
//  *
//  *  - Three columns are empty ruled boxes rather than printed values: Recovery,
//  *    Remaining Balance, and the customer's signature. They are filled in on the
//  *    doorstep with a pen in one hand and the sheet against a wall.
//  *  - Remaining is left to the collector rather than printed, because the only
//  *    honest figure would be one that assumed the customer paid in full — and
//  *    the whole point of the column is what happens when they do not. It is
//  *    `Balance − Recovery`, and both of those are in front of them.
//  *  - The signature is the sheet's receipt. A customer who hands over cash has
//  *    nothing else to show for it until the office posts the payment, so the
//  *    box sits on their own row, not at the foot of the page.
//  *  - Rows are taller than the invoice's for the same reason.
//  *  - The totals row leaves all three blank too, so the collector adds up what
//  *    they actually took and signs against their own figure.
//  *
//  * Eight columns on A4 portrait is what sets the type size: the grid is sized to
//  * the pen, and the print shrinks to fit around it. Type is small throughout —
//  * this is a working sheet read at arm's length, and every point of size is a
//  * row that no longer fits on the page.
//  *
//  * ## A document is a stack of sheets
//  *
//  * One request can cover a day's rounds or a week's, and the result is still a
//  * stack of individual sheets rather than one merged list — each begins on a new
//  * page with its own letterhead, totals and signature line, because each is
//  * handed to a different person.
//  *
//  * A round with nobody to call on is not printed. A sheet with no rows is paper
//  * that nobody carries anywhere, and a week's export used to be padded with
//  * them. The service still reports such rounds, so the screen can say they
//  * exist; the printer is the one place they are dropped.
//  *
//  * Like every renderer here it receives a DTO and nothing else: no database, no
//  * arithmetic on money beyond laying out strings the service already computed.
//  */

// const LEFT = PAGE.margin;
// const RIGHT = PAGE.margin + PAGE.width;

// /**
//  * Widths sum to the usable A4 portrait width (511.28pt).
//  *
//  * Balance keeps the widest of the money columns because it is the only one with
//  * printed figures in it, and the totals row puts a whole round's outstanding
//  * there — six digits and separators. The three write-in columns need room for
//  * handwriting rather than for type, which is a different and smaller number.
//  */
// export const COLUMNS = [
//   { key: 'index', label: 'S.No', width: 26, align: 'right' },
//   { key: 'name', label: 'Customer Name', width: 112, align: 'left' },
//   { key: 'address', label: 'Address', width: 93.28, align: 'left' },
//   { key: 'lastPayment', label: 'Last Payment', width: 52, align: 'left' },
//   { key: 'balance', label: 'Balance', width: 62, align: 'right' },
//   { key: 'recovery', label: 'Recovery', width: 54, align: 'right' },
//   { key: 'remaining', label: 'Remaining Balance', width: 54, align: 'right' },
//   { key: 'signature', label: 'Customer Signature', width: 58, align: 'center' },
// ] as const;

// type ColumnKey = (typeof COLUMNS)[number]['key'];

// /** Left edge of each column, then the right edge of the table. */
// const COLUMN_X: number[] = COLUMNS.reduce<number[]>((edges, column) => {
//   const last = edges[edges.length - 1] ?? LEFT;
//   return [...edges, last + column.width];
// }, [LEFT]);

// const HEAD_HEIGHT = 22;
// /**
//  * Taller than the invoice's rows, and deliberately not reduced along with the
//  * type: three of these cells are written in by hand, and a signature needs the
//  * height whatever size the printed columns are set in.
//  */
// const ROW_HEIGHT = 26;
// const CELL_PAD = 4;

// /** Vertical padding a row keeps around wrapped text, top and bottom together. */
// const ROW_TEXT_PAD = 12;

// const CONTACT_ICON = 7;
// const CONTACT_ICON_GAP = 4;

// const DAY_LABELS: Record<string, string> = {
//   MONDAY: 'Monday',
//   TUESDAY: 'Tuesday',
//   WEDNESDAY: 'Wednesday',
//   THURSDAY: 'Thursday',
//   FRIDAY: 'Friday',
//   SATURDAY: 'Saturday',
//   SUNDAY: 'Sunday',
// };

// function line(doc: Pdf, x1: number, y1: number, x2: number, y2: number): void {
//   doc.save().lineWidth(0.6).strokeColor(INK.line).moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
// }

// function box(doc: Pdf, x: number, y: number, width: number, height: number): void {
//   doc.save().lineWidth(0.6).strokeColor(INK.line).rect(x, y, width, height).stroke().restore();
// }

// function band(doc: Pdf, x: number, y: number, width: number, height: number): void {
//   doc.save().fillColor(INK.band).rect(x, y, width, height).fill().restore();
// }

// function innerWidth(key: ColumnKey): number {
//   const column = COLUMNS.find((entry) => entry.key === key);
//   return column ? column.width - CELL_PAD * 2 : 0;
// }

// /**
//  * One grid cell's text.
//  *
//  * `wrap` decides between the two behaviours the grid needs: figures and dates
//  * are single-line and clipped, while a customer name or an address wraps —
//  * truncating either could send the collector to the wrong door.
//  */
// function cell(doc: Pdf, key: ColumnKey, text: string, y: number, wrap = false, maxHeight?: number): void {
//   const index = COLUMNS.findIndex((column) => column.key === key);
//   const column = COLUMNS[index];
//   const x = COLUMN_X[index];
//   if (!column || x === undefined) return;
//   doc.text(text, x + CELL_PAD, y, {
//     width: column.width - CELL_PAD * 2,
//     align: column.align,
//     lineBreak: wrap,
//     ellipsis: !wrap,
//     ...(maxHeight === undefined ? {} : { height: maxHeight }),
//   });
// }

// /** The letterhead. Drawn once at the top of every sheet. */
// function header(doc: Pdf, business: RecoveryChallanBusiness, title: string): number {
//   const top = PAGE.margin;
//   const pad = 8;
//   const titleWidth = 150;
//   const titleX = RIGHT - titleWidth;
//   let textLeft = LEFT + pad;

//   if (business.logo && tryImage(doc, business.logo, LEFT + pad, top + pad, [40, 40])) {
//     textLeft = LEFT + pad + 50;
//   }

//   const textWidth = titleX - textLeft - pad;
//   doc.fillColor(INK.text).font('Helvetica-Bold').fontSize(13);
//   doc.text(business.name, textLeft, top + pad, { width: textWidth });

//   doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
//   const contact: { icon: string; text: string }[] = [];
//   if (business.address) contact.push({ icon: ICON.pin, text: business.address });
//   if (business.phones.length > 0) {
//     contact.push({ icon: ICON.phone, text: business.phones.join('  ·  ') });
//   }

//   let contactY = doc.y + 2;
//   for (const row of contact) {
//     drawIcon(doc, row.icon, textLeft, contactY + 0.5, CONTACT_ICON, INK.muted);
//     doc.text(row.text, textLeft + CONTACT_ICON + CONTACT_ICON_GAP, contactY, {
//       width: textWidth - CONTACT_ICON - CONTACT_ICON_GAP,
//     });
//     contactY = doc.y + 1;
//   }

//   const bottom = Math.max(doc.y, top + pad + 40) + pad;
//   const height = bottom - top;

//   box(doc, LEFT, top, PAGE.width, height);
//   line(doc, titleX, top, titleX, bottom);

//   doc.font('Helvetica-Bold').fontSize(11).fillColor(INK.text);
//   doc.text(title, titleX, top + height / 2 - 6, {
//     width: titleWidth,
//     align: 'center',
//     lineBreak: false,
//   });

//   return bottom + 8;
// }

// interface Fact {
//   label: string;
//   value: string;
//   strong?: boolean;
// }

// /**
//  * A label/value column.
//  *
//  * Values wrap and the row advances by whichever side is taller, so a long note
//  * or a round shared by three bookers pushes the next fact down rather than
//  * printing over it.
//  */
// function facts(doc: Pdf, rows: Fact[], x: number, y: number, width: number, labelWidth: number): number {
//   let cursor = y;
//   for (const row of rows) {
//     doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
//     doc.text(row.label, x, cursor + (row.strong ? 1 : 0), { width: labelWidth, lineBreak: false });

//     doc.font(row.strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(row.strong ? 9 : 8).fillColor(INK.text);
//     doc.text(row.value, x + labelWidth, cursor, { width: width - labelWidth });

//     cursor = Math.max(doc.y + 1, cursor + 12);
//   }
//   return cursor;
// }

// /** The round this sheet is for, and what it adds up to before anyone walks it. */
// function sheetFacts(
//   doc: Pdf,
//   business: RecoveryChallanBusiness,
//   sheet: RecoveryChallanSheet,
//   generatedAt: Date,
//   y: number,
// ): number {
//   const rightWidth = 180;
//   const rightX = RIGHT - rightWidth;

//   const left: Fact[] = [
//     { label: 'Area', value: sheet.area.name, strong: true },
//     { label: 'Route day', value: DAY_LABELS[sheet.area.routeDay] ?? sheet.area.routeDay },
//     // Omitted when the round has no active assignee: the collector's sheet
//     // should not carry a field that names nobody. Plural when the round is
//     // shared, which is ordinary — a split street is one area with two bookers,
//     // and naming only the first would be wrong for the other half of it.
//     ...(sheet.orderBookerNames.length > 0
//       ? [
//           {
//             label: sheet.orderBookerNames.length === 1 ? 'Order Booker' : 'Order Bookers',
//             value: sheet.orderBookerNames.join(', '),
//           },
//         ]
//       : []),
//     ...(sheet.area.notes ? [{ label: 'Note', value: sheet.area.notes }] : []),
//   ];

//   const right: Fact[] = [
//     // Numeric, so it is one token that can never break across two lines in the
//     // narrow right column, and reads the same way on every sheet.
//     { label: 'Date', value: formatDateNumeric(generatedAt, business.timezone), strong: true },
//     { label: 'Customers', value: String(sheet.customerCount) },
//     {
//       label: 'Outstanding',
//       value: `${business.currency} ${formatMoney(sheet.totalOutstanding)}`,
//       strong: true,
//     },
//   ];

//   const leftBottom = facts(doc, left, LEFT, y, rightX - LEFT - 16, 52);
//   const rightBottom = facts(doc, right, rightX, y, rightWidth, 60);
//   return Math.max(leftBottom, rightBottom) + 6;
// }

// function tableHead(doc: Pdf, y: number): number {
//   band(doc, LEFT, y, PAGE.width, HEAD_HEIGHT);
//   line(doc, LEFT, y, RIGHT, y);
//   doc.font('Helvetica-Bold').fontSize(6.5).fillColor(INK.text);
//   // Wrapped and top-aligned: three of these labels need two lines on a column
//   // this narrow, and clipping a heading to "Remaining" would leave the
//   // collector guessing which figure belongs in the box. No height cap — the
//   // labels are fixed strings that fit the band, and a cap tight enough to be
//   // worth having is tight enough to swallow a second line.
//   for (const column of COLUMNS) cell(doc, column.key, column.label, y + 4, true);
//   line(doc, LEFT, y + HEAD_HEIGHT, RIGHT, y + HEAD_HEIGHT);
//   return y + HEAD_HEIGHT;
// }

// /** Closes the grid on a page: the column rules from the head down to `bottom`. */
// function columnRules(doc: Pdf, top: number, bottom: number): void {
//   for (const x of COLUMN_X) line(doc, x, top, x, bottom);
// }

// function lastPaymentLabel(line_: RecoveryChallanLine, timezone: string): string {
//   // "Never" rather than a dash: it is the single most useful thing on the row
//   // for deciding how hard to press, and an empty cell reads as missing data.
//   return line_.lastPaymentAt ? formatDateNumeric(line_.lastPaymentAt, timezone) : 'Never';
// }

// function rows(doc: Pdf, business: RecoveryChallanBusiness, sheet: RecoveryChallanSheet, startY: number): number {
//   const limit = doc.page.height - PAGE.margin - 24;
//   const timezone = business.timezone;
//   let top = startY;
//   let y = tableHead(doc, top);

//   const breakPage = () => {
//     columnRules(doc, top, y);
//     doc.addPage();
//     top = PAGE.margin;
//     y = tableHead(doc, top);
//   };

//   // The ceiling is what one empty page can hold, so a pathologically long name
//   // cannot ask for a row that would never fit and loop the pagination.
//   const maxRowHeight = limit - PAGE.margin - HEAD_HEIGHT - ROW_HEIGHT;

//   for (const item of sheet.lines) {
//     doc.font('Helvetica').fontSize(7).fillColor(INK.text);

//     // Measured with the row's own font already selected — `heightOfString`
//     // answers for whatever font is current, not the one used later. The row is
//     // as tall as the longer of name and address needs: a three-line address
//     // gets three lines, and the row below starts underneath it, not through it.
//     const nameHeight = doc.heightOfString(item.name, { width: innerWidth('name') });
//     const addressHeight = doc.heightOfString(item.address ?? '', { width: innerWidth('address') });
//     const rowHeight = Math.min(
//       Math.max(ROW_HEIGHT, Math.max(nameHeight, addressHeight) + ROW_TEXT_PAD),
//       maxRowHeight,
//     );

//     if (y + rowHeight > limit) {
//       breakPage();
//       doc.font('Helvetica').fontSize(7).fillColor(INK.text);
//     }

//     const textTop = y + ROW_TEXT_PAD / 2;
//     cell(doc, 'index', String(item.index), textTop + 1);
//     cell(doc, 'name', item.name, textTop, true, rowHeight - ROW_TEXT_PAD);
//     cell(doc, 'address', item.address ?? '—', textTop, true, rowHeight - ROW_TEXT_PAD);
//     cell(doc, 'lastPayment', lastPaymentLabel(item, timezone), textTop + 1);
//     doc.font('Helvetica-Bold');
//     cell(doc, 'balance', formatMoney(item.balance), textTop + 1);
//     doc.font('Helvetica');
//     // Recovery, Remaining and Signature are deliberately empty: these are the
//     // boxes that get written in at the door.

//     y += rowHeight;
//     line(doc, LEFT, y, RIGHT, y);
//   }

//   // The totals row belongs to the grid, so it is never stranded on a fresh page
//   // without the head above it.
//   if (y + ROW_HEIGHT > limit) breakPage();
//   band(doc, LEFT, y, PAGE.width, ROW_HEIGHT);
//   doc.font('Helvetica-Bold').fontSize(7.5).fillColor(INK.text);
//   // Under Customer Name rather than Address: Address is the narrower of the
//   // two, and a three-figure round would run the label past its edge.
//   cell(doc, 'name', `Total — ${sheet.customerCount} customer${sheet.customerCount === 1 ? '' : 's'}`, y + 8);
//   cell(doc, 'balance', formatMoney(sheet.totalOutstanding), y + 8);
//   // Recovery, Remaining and the signature are left blank on purpose: the
//   // collector adds up what was actually taken and signs against their own
//   // figure, which is the only one that can be reconciled against the cash.
//   y += ROW_HEIGHT;
//   line(doc, LEFT, y, RIGHT, y);

//   columnRules(doc, top, y);
//   return y;
// }

// /** Two signature rules, pinned to the foot of the sheet. */
// function signatures(doc: Pdf, y: number): void {
//   const bottomLimit = doc.page.height - PAGE.margin;
//   const height = 36;

//   if (y + height + 12 > bottomLimit) doc.addPage();
//   const ruleY = Math.max(y + height, bottomLimit - height);

//   const width = 150;
//   const slots: [number, string][] = [
//     [LEFT, 'Recovered by (signature)'],
//     [RIGHT - width, 'Received in office'],
//   ];
//   doc.font('Helvetica').fontSize(7).fillColor(INK.muted);
//   for (const [x, label] of slots) {
//     line(doc, x, ruleY, x + width, ruleY);
//     doc.text(label, x, ruleY + 3, { width, align: 'center', lineBreak: false });
//   }
// }

// /** The document's own name, and the note stamped along the foot of every page. */
// function titles(challan: RecoveryChallan, printed: RecoveryChallanSheet[]): { title: string; footer: string } {
//   const only = printed.length === 1 ? printed[0] : undefined;
//   const scope = only ? only.area.name : `${printed.length} rounds`;
//   return {
//     title: only ? `Recovery Challan — ${only.area.name}` : `Recovery Challans — ${printed.length} rounds`,
//     footer: `${challan.business.name} · ${scope} · Generated ${formatDateTime(
//       challan.generatedAt,
//       challan.business.timezone,
//     )}`,
//   };
// }

// /** The sheets worth printing: those with somebody on them to call on. */
// export function printableSheets(challan: RecoveryChallan): RecoveryChallanSheet[] {
//   return challan.sheets.filter((sheet) => sheet.lines.length > 0);
// }

// export async function renderRecoveryChallanPdf(challan: RecoveryChallan): Promise<Buffer> {
//   const printed = printableSheets(challan);
//   const { title, footer } = titles(challan, printed);
//   const doc = createPdf(title, challan.business.name);

//   if (printed.length === 0) {
//     // Either no round matched, or every round that did has nobody owing. Still
//     // a valid document — printing the explanation is better than an error for
//     // something a filter can produce.
//     const y = header(doc, challan.business, 'Recovery Challan');
//     doc.font('Helvetica-Oblique').fontSize(8).fillColor(INK.muted);
//     doc.text(
//       challan.sheets.length === 0
//         ? 'No active round matches this selection.'
//         : 'Nothing to collect: no customer on the selected rounds has an outstanding balance.',
//       LEFT,
//       y + 10,
//       { width: PAGE.width, align: 'center', lineBreak: false },
//     );
//   } else {
//     printed.forEach((sheet, index) => {
//       // Every round starts its own page: these are handed to different people,
//       // so two rounds sharing a sheet of paper would have to be cut in half.
//       if (index > 0) doc.addPage();

//       let y = header(doc, challan.business, 'Recovery Challan');
//       y = sheetFacts(doc, challan.business, sheet, challan.generatedAt, y);
//       y = rows(doc, challan.business, sheet, y);
//       signatures(doc, y);
//     });
//   }

//   paginate(doc, footer);

//   return toBuffer(doc);
// }



import { ICON, PAGE, createPdf, drawIcon, toBuffer, tryImage, type Pdf } from './pdf.js';
import { formatDateNumeric, formatDateTime, formatMoney } from './format.js';
import type {
  RecoveryChallan,
  RecoveryChallanBusiness,
  RecoveryChallanLine,
  RecoveryChallanSheet,
} from '../recovery/recovery.service.js';

/**
 * Print-safe styling.
 *
 * Critical content is intentionally pure black with opaque vector strokes.
 * Do not use muted/grayscale theme tokens for text or rules on this working
 * document: many office printers, browser print pipelines and toner-saving
 * modes make thin gray rules/text look broken or blurred. The one gray is the
 * table head's background, a light fill behind black type that only sets the
 * head apart; if a printer drops it, nothing becomes unreadable.
 */
const PRINT_BLACK = '#000000';
const HEAD_FILL = '#E6E6E6';
/** One width for every rule, so no line (the totals row's top included) looks thinner. */
const TABLE_RULE_WIDTH = 1;
const OUTER_RULE_WIDTH = TABLE_RULE_WIDTH;


/**
 * The recovery challan template.
 *
 * A collector's working sheet, not a statement: it is carried, written on, and
 * signed. Everything about the layout follows from that.
 *
 *  - Two columns are empty ruled boxes rather than printed values: Recovery and
 *    the customer's signature. They are filled in on the doorstep with a pen in
 *    one hand and the sheet against a wall. There is no Remaining column: it was
 *    `Balance − Recovery`, both of which are in front of the collector.
 *  - The signature is the sheet's receipt. A customer who hands over cash has
 *    nothing else to show for it until the office posts the payment, so the
 *    box sits on their own row, not at the foot of the page.
 *  - Rows are taller than the invoice's for the same reason.
 *  - The totals row leaves both blank too, so the collector adds up what
 *    they actually took and signs against their own figure.
 *
 * Eleven columns on A4 portrait is what sets the type size: the grid is sized to
 * the pen, and the print shrinks to fit around it. Type is small throughout —
 * this is a working sheet read at arm's length, and every point of size is a
 * row that no longer fits on the page.
 *
 * Contact is printed because a collector who cannot find the shop rings it
 * rather than walking away, and the office is not there to ask.
 *
 * ## A document is a stack of sheets
 *
 * One request can cover a day's rounds or a week's, and the result is still a
 * stack of individual sheets rather than one merged list — each begins on a new
 * page with its own letterhead, totals and signature line, because each is
 * handed to a different person.
 *
 * A round with nobody to call on is not printed. A sheet with no rows is paper
 * that nobody carries anywhere, and a week's export used to be padded with
 * them. The service still reports such rounds, so the screen can say they
 * exist; the printer is the one place they are dropped.
 *
 * Like every renderer here it receives a DTO and nothing else: no database, no
 * arithmetic on money beyond laying out strings the service already computed.
 */

const LEFT = PAGE.margin;
const RIGHT = PAGE.margin + PAGE.width;

/**
 * Widths sum to the usable A4 portrait width (511.28pt).
 *
 * Every figure column is sized from a measurement, not an estimate, at the 6.5pt
 * the rows are set in and with the cell's 3.5pt padding taken off each side:
 *
 *   `C-9999999`      32.2pt                           → Code 40
 *   `0300 1234567`   41.6pt  (41.9pt with a hyphen)   → Contact 49
 *   `11-09-2026`     33.2pt                           → each Date 41
 *   `1,234,567.89`   38.0pt                           → each amount 46
 *   `12,345,678.00`  43.2pt, bold, in the totals row  → Balance 51
 *
 * each with a little to spare. Contact has been too narrow before, by reasoning
 * about the type size instead of measuring it, and a phone number that wraps is
 * two lines per row for every customer on the sheet. Re-measure whenever the row
 * font or padding changes — the tests fail if it is wrong. Anything longer, such
 * as `+92 300 1234567`, still wraps rather than clipping: a truncated phone
 * number is worse than a wrapped one, because it looks dialable.
 *
 * What is left goes to Name and Address, mostly to Address: names are short and
 * addresses are not, so it is the column that wraps. The two write-in columns are
 * the smallest they can be while still leaving room for a pen.
 *
 * `group` joins sub-columns under one heading in the head: Last Sale (what the
 * last invoice came to, and when) and Last Payment (what was received, and when).
 */
export const COLUMNS = [
  { key: 'code', label: 'Code', width: 40, align: 'left' },
  { key: 'name', label: 'Customer Name', width: 50, align: 'left' },
  { key: 'address', label: 'Address', width: 65.28, align: 'left' },
  { key: 'contact', label: 'Contact', width: 49, align: 'left' },
  { key: 'saleInvoice', label: 'Invoice', width: 46, align: 'right', group: 'Last Sale' },
  { key: 'saleDate', label: 'Date', width: 41, align: 'left', group: 'Last Sale' },
  { key: 'paymentReceived', label: 'Received', width: 46, align: 'right', group: 'Last Payment' },
  { key: 'paymentDate', label: 'Date', width: 41, align: 'left', group: 'Last Payment' },
  { key: 'balance', label: 'Balance', width: 51, align: 'right' },
  { key: 'recovery', label: 'Recovery', width: 38, align: 'right' },
  { key: 'signature', label: 'Customer Signature', width: 44, align: 'center' },
] as const satisfies readonly {
  key: string;
  label: string;
  width: number;
  align: 'left' | 'right' | 'center';
  group?: string;
}[];

type ColumnKey = (typeof COLUMNS)[number]['key'];

/** A column's heading group, if it has one. */
function groupOf(index: number): string | undefined {
  const column = COLUMNS[index] as { group?: string } | undefined;
  return column?.group;
}

/** Left edge of each column, then the right edge of the table. */
const COLUMN_X: number[] = COLUMNS.reduce<number[]>((edges, column) => {
  const last = edges[edges.length - 1] ?? LEFT;
  return [...edges, last + column.width];
}, [LEFT]);

/**
 * The type for this sheet, in one place.
 *
 * Set smaller than the other documents' on purpose: this is a working sheet read
 * at arm's length with a pen in the other hand, and every point of size is a row
 * that no longer fits on the page. A long round that took six pages now takes
 * fewer. Only this renderer reads these, so the invoice, the reports and the
 * ledger are unaffected.
 *
 * Changing any of the body sizes changes how wide a phone number or a date is,
 * and the column widths above are measured against these — see the note there.
 */
const FONT = {
  letterheadName: 12,
  letterhead: 7.5,
  documentTitle: 10.5,
  fact: 7.5,
  factStrong: 8.5,
  tableHead: 6,
  body: 6.5,
  total: 6.75,
  signature: 7.5,
  note: 8,
} as const;

/** Two heading rows: group titles above, column labels below. */
const HEAD_HEIGHT = 26;
/**
 * Shorter than it was, but still taller than the type needs, and deliberately
 * not reduced in step with it: three of these cells are written in by hand, and a
 * signature needs the height whatever size the printed columns are set in. 24pt
 * is roughly twice the height of a handwritten line of figures.
 */
const ROW_HEIGHT = 24;
const CELL_PAD = 3.5;

/** Vertical padding a row keeps around wrapped text, top and bottom together. */
const ROW_TEXT_PAD = 8;

const CONTACT_ICON = 7;
const CONTACT_ICON_GAP = 4;

const DAY_LABELS: Record<string, string> = {
  MONDAY: 'Monday',
  TUESDAY: 'Tuesday',
  WEDNESDAY: 'Wednesday',
  THURSDAY: 'Thursday',
  FRIDAY: 'Friday',
  SATURDAY: 'Saturday',
  SUNDAY: 'Sunday',
};

function line(
  doc: Pdf,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  width = TABLE_RULE_WIDTH,
): void {
  doc
    .save()
    .lineWidth(width)
    .strokeColor(PRINT_BLACK)
    .moveTo(x1, y1)
    .lineTo(x2, y2)
    .stroke()
    .restore();
}

function box(doc: Pdf, x: number, y: number, width: number, height: number): void {
  doc
    .save()
    .lineWidth(OUTER_RULE_WIDTH)
    .strokeColor(PRINT_BLACK)
    .rect(x, y, width, height)
    .stroke()
    .restore();
}

/**
 * The table head's background. Drawn before any rule or label so the black
 * strokes sit on top of it; the rows and the totals row have no fill at all,
 * which also means nothing paints over the separator above them.
 */
function headFill(doc: Pdf, x: number, y: number, width: number, height: number): void {
  doc.save().fillColor(HEAD_FILL).rect(x, y, width, height).fill().restore();
}

function innerWidth(key: ColumnKey): number {
  const column = COLUMNS.find((entry) => entry.key === key);
  return column ? column.width - CELL_PAD * 2 : 0;
}

/**
 * One grid cell's text.
 *
 * `wrap` decides between the two behaviours the grid needs: figures and dates
 * are single-line and clipped, while a customer name or an address wraps —
 * truncating either could send the collector to the wrong door.
 */
function cell(doc: Pdf, key: ColumnKey, text: string, y: number, wrap = false, maxHeight?: number): void {
  const index = COLUMNS.findIndex((column) => column.key === key);
  const column = COLUMNS[index];
  const x = COLUMN_X[index];
  if (!column || x === undefined) return;
  doc.text(text, x + CELL_PAD, y, {
    width: column.width - CELL_PAD * 2,
    align: column.align,
    lineBreak: wrap,
    ellipsis: !wrap,
    ...(maxHeight === undefined ? {} : { height: maxHeight }),
  });
}

/** The letterhead. Drawn once at the top of every sheet. */
function header(doc: Pdf, business: RecoveryChallanBusiness, title: string): number {
  const top = PAGE.margin;
  const pad = 8;
  const titleWidth = 150;
  const titleX = RIGHT - titleWidth;
  let textLeft = LEFT + pad;

  if (business.logo && tryImage(doc, business.logo, LEFT + pad, top + pad, [40, 40])) {
    textLeft = LEFT + pad + 50;
  }

  const textWidth = titleX - textLeft - pad;
  doc.fillColor(PRINT_BLACK).font('Helvetica-Bold').fontSize(FONT.letterheadName);
  doc.text(business.name, textLeft, top + pad, { width: textWidth });

  doc.font('Helvetica').fontSize(FONT.letterhead).fillColor(PRINT_BLACK);
  const contact: { icon: string; text: string }[] = [];
  if (business.address) contact.push({ icon: ICON.pin, text: business.address });
  if (business.phones.length > 0) {
    contact.push({ icon: ICON.phone, text: business.phones.join('  ·  ') });
  }

  let contactY = doc.y + 2;
  for (const row of contact) {
    drawIcon(doc, row.icon, textLeft, contactY + 0.5, CONTACT_ICON, PRINT_BLACK);
    doc.text(row.text, textLeft + CONTACT_ICON + CONTACT_ICON_GAP, contactY, {
      width: textWidth - CONTACT_ICON - CONTACT_ICON_GAP,
    });
    contactY = doc.y + 1;
  }

  const bottom = Math.max(doc.y, top + pad + 40) + pad;
  const height = bottom - top;

  box(doc, LEFT, top, PAGE.width, height);
  line(doc, titleX, top, titleX, bottom, OUTER_RULE_WIDTH);

  doc.font('Helvetica-Bold').fontSize(FONT.documentTitle).fillColor(PRINT_BLACK);
  doc.text(title, titleX, top + height / 2 - 6, {
    width: titleWidth,
    align: 'center',
    lineBreak: false,
  });

  return bottom + 8;
}

interface Fact {
  label: string;
  value: string;
  strong?: boolean;
}

/**
 * A label/value column.
 *
 * Values wrap and the row advances by whichever side is taller, so a long note
 * or a round shared by three bookers pushes the next fact down rather than
 * printing over it.
 */
function facts(doc: Pdf, rows: Fact[], x: number, y: number, width: number, labelWidth: number): number {
  let cursor = y;
  for (const row of rows) {
    doc.font('Helvetica').fontSize(FONT.fact).fillColor(PRINT_BLACK);
    doc.text(row.label, x, cursor + (row.strong ? 1 : 0), { width: labelWidth, lineBreak: false });

    doc.font(row.strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(row.strong ? FONT.factStrong : FONT.fact).fillColor(PRINT_BLACK);
    doc.text(row.value, x + labelWidth, cursor, { width: width - labelWidth });

    cursor = Math.max(doc.y + 1, cursor + 10.5);
  }
  return cursor;
}

/** The round this sheet is for, and what it adds up to before anyone walks it. */
function sheetFacts(
  doc: Pdf,
  business: RecoveryChallanBusiness,
  sheet: RecoveryChallanSheet,
  generatedAt: Date,
  y: number,
): number {
  const rightWidth = 180;
  const rightX = RIGHT - rightWidth;

  const left: Fact[] = [
    { label: 'Area', value: sheet.area.name, strong: true },
    { label: 'Route day', value: DAY_LABELS[sheet.area.routeDay] ?? sheet.area.routeDay },
    // Omitted when the round has no active assignee: the collector's sheet
    // should not carry a field that names nobody. Plural when the round is
    // shared, which is ordinary — a split street is one area with two bookers,
    // and naming only the first would be wrong for the other half of it.
    ...(sheet.orderBookerNames.length > 0
      ? [
        {
          label: sheet.orderBookerNames.length === 1 ? 'Order Booker' : 'Order Bookers',
          value: sheet.orderBookerNames.join(', '),
        },
      ]
      : []),
    ...(sheet.area.notes ? [{ label: 'Note', value: sheet.area.notes }] : []),
  ];

  const right: Fact[] = [
    // Numeric, so it is one token that can never break across two lines in the
    // narrow right column, and reads the same way on every sheet.
    { label: 'Date', value: formatDateNumeric(generatedAt, business.timezone), strong: true },
    { label: 'Customers', value: String(sheet.customerCount) },
    {
      label: 'Outstanding',
      value: `${business.currency} ${formatMoney(sheet.totalOutstanding)}`,
      strong: true,
    },
  ];

  const leftBottom = facts(doc, left, LEFT, y, rightX - LEFT - 16, 52);
  const rightBottom = facts(doc, right, rightX, y, rightWidth, 60);
  return Math.max(leftBottom, rightBottom) + 6;
}

function tableHead(doc: Pdf, y: number): number {
  const half = HEAD_HEIGHT / 2;
  headFill(doc, LEFT, y, PAGE.width, HEAD_HEIGHT);
  line(doc, LEFT, y, RIGHT, y);
  doc.font('Helvetica-Bold').fontSize(FONT.tableHead).fillColor(PRINT_BLACK);

  for (let index = 0; index < COLUMNS.length; index += 1) {
    const column = COLUMNS[index];
    if (!column) continue;
    if (groupOf(index)) {
      // Sub-columns sit in the lower row, under their group's title.
      cell(doc, column.key, column.label, y + half + (half - FONT.tableHead) / 2 - 0.5, false);
    } else {
      // A lone heading is centred over the full head. It wraps: "Customer
      // Signature" needs two lines on a column this narrow, and clipping a
      // heading would leave the collector guessing which box is which.
      const height = doc.heightOfString(column.label, { width: column.width - CELL_PAD * 2 });
      cell(doc, column.key, column.label, y + (HEAD_HEIGHT - height) / 2, true);
    }
  }

  // Each group's title is centred across its whole span, over a rule that marks
  // where the span ends.
  for (let index = 0; index < COLUMNS.length; index += 1) {
    const group = groupOf(index);
    if (!group || groupOf(index - 1) === group) continue;
    let last = index;
    while (groupOf(last + 1) === group) last += 1;
    const x1 = COLUMN_X[index] ?? LEFT;
    const x2 = COLUMN_X[last + 1] ?? RIGHT;
    line(doc, x1, y + half, x2, y + half);
    doc.text(group, x1, y + (half - FONT.tableHead) / 2 - 0.5, {
      width: x2 - x1,
      align: 'center',
      lineBreak: false,
    });
  }

  line(doc, LEFT, y + HEAD_HEIGHT, RIGHT, y + HEAD_HEIGHT);
  return y + HEAD_HEIGHT;
}

/**
 * Closes the grid on a page: the column rules from the head down to `bottom`.
 *
 * The rule between two sub-columns of one group starts at the head's midline, so
 * the group's title is not split in two.
 */
function columnRules(doc: Pdf, top: number, bottom: number): void {
  COLUMN_X.forEach((x, index) => {
    const inside = index > 0 && groupOf(index) !== undefined && groupOf(index) === groupOf(index - 1);
    line(doc, x, inside ? top + HEAD_HEIGHT / 2 : top, x, bottom);
  });
}

/**
 * When this customer last bought something.
 *
 * A dash when there is no sale on record, not "Never". A customer can owe money
 * and have no sale in this system at all — a balance carried over from the old
 * books — and "Never" would assert that they have never bought, which is not
 * something the data can say. The dash says only what is true: nothing recorded.
 *
 * Read next to the last payment it tells the collector how long the account has
 * been quiet from both sides: still buying and not paying is a different
 * conversation from not having bought in months.
 */
function lastSaleLabel(line_: RecoveryChallanLine, timezone: string): string {
  return line_.lastSaleAt ? formatDateNumeric(line_.lastSaleAt, timezone) : '—';
}

/** What that last sale came to; a dash when no sale is on record. */
function lastSaleAmountLabel(line_: RecoveryChallanLine): string {
  return line_.lastSaleAmount === null || line_.lastSaleAmount === undefined ? '—' : formatMoney(line_.lastSaleAmount);
}

/** What the last payment was; a dash when the customer has never paid. */
function lastPaymentAmountLabel(line_: RecoveryChallanLine): string {
  return line_.lastPaymentAmount === null || line_.lastPaymentAmount === undefined
    ? '—'
    : formatMoney(line_.lastPaymentAmount);
}

function lastPaymentLabel(line_: RecoveryChallanLine, timezone: string): string {
  // "Never" rather than a dash: it is the single most useful thing on the row
  // for deciding how hard to press, and an empty cell reads as missing data.
  return line_.lastPaymentAt ? formatDateNumeric(line_.lastPaymentAt, timezone) : 'Never';
}

function rows(doc: Pdf, business: RecoveryChallanBusiness, sheet: RecoveryChallanSheet, startY: number): number {
  const limit = doc.page.height - PAGE.margin - 24;
  const timezone = business.timezone;
  let top = startY;
  let y = tableHead(doc, top);

  const breakPage = () => {
    columnRules(doc, top, y);
    doc.addPage();
    top = PAGE.margin;
    y = tableHead(doc, top);
  };

  // The ceiling is what one empty page can hold, so a pathologically long name
  // cannot ask for a row that would never fit and loop the pagination.
  const maxRowHeight = limit - PAGE.margin - HEAD_HEIGHT - ROW_HEIGHT;

  for (const item of sheet.lines) {
    doc.font('Helvetica').fontSize(FONT.body).fillColor(PRINT_BLACK);

    // Measured with the row's own font already selected — `heightOfString`
    // answers for whatever font is current, not the one used later. The row is
    // as tall as the longer of name and address needs: a three-line address
    // gets three lines, and the row below starts underneath it, not through it.
    const nameHeight = doc.heightOfString(item.name, { width: innerWidth('name') });
    const addressHeight = doc.heightOfString(item.address ?? '', { width: innerWidth('address') });
    // The phone is measured too: it wraps rather than clips, and a number that
    // takes two lines has to be given them or it prints over the row below.
    const contactHeight = doc.heightOfString(item.phone ?? '', { width: innerWidth('contact') });
    const rowHeight = Math.min(
      Math.max(ROW_HEIGHT, Math.max(nameHeight, addressHeight, contactHeight) + ROW_TEXT_PAD),
      maxRowHeight,
    );

    if (y + rowHeight > limit) {
      breakPage();
      doc.font('Helvetica').fontSize(FONT.body).fillColor(PRINT_BLACK);
    }

    const textTop = y + ROW_TEXT_PAD / 2;
    cell(doc, 'code', item.code, textTop + 1);
    cell(doc, 'name', item.name, textTop, true, rowHeight - ROW_TEXT_PAD);
    cell(doc, 'address', item.address ?? '—', textTop, true, rowHeight - ROW_TEXT_PAD);
    // A dash rather than an empty cell, as with the address: blank reads as
    // missing data, while a dash says the shop has no number for this customer
    // — which is the thing the collector needs to know before they set off.
    cell(doc, 'contact', item.phone ?? '—', textTop, true, rowHeight - ROW_TEXT_PAD);
    cell(doc, 'saleInvoice', lastSaleAmountLabel(item), textTop + 1);
    cell(doc, 'saleDate', lastSaleLabel(item, timezone), textTop + 1);
    cell(doc, 'paymentReceived', lastPaymentAmountLabel(item), textTop + 1);
    cell(doc, 'paymentDate', lastPaymentLabel(item, timezone), textTop + 1);
    doc.font('Helvetica-Bold');
    cell(doc, 'balance', formatMoney(item.balance), textTop + 1);
    doc.font('Helvetica');
    // Recovery and Signature are deliberately empty: these are the
    // boxes that get written in at the door.

    y += rowHeight;
    line(doc, LEFT, y, RIGHT, y);
  }

  // The totals row belongs to the grid, so it is never stranded on a fresh page
  // without the head above it.
  if (y + ROW_HEIGHT > limit) breakPage();
  doc.font('Helvetica-Bold').fontSize(FONT.total).fillColor(PRINT_BLACK);
  // Under Customer Name rather than Address: Address is the narrower of the
  // two, and a three-figure round would run the label past its edge.
  cell(doc, 'name', `Total - ${sheet.customerCount} customer${sheet.customerCount === 1 ? '' : 's'}`, y + 7);
  cell(doc, 'balance', formatMoney(sheet.totalOutstanding), y + 7);
  // Recovery and the signature are left blank on purpose: the
  // collector adds up what was actually taken and signs against their own
  // figure, which is the only one that can be reconciled against the cash.
  y += ROW_HEIGHT;
  line(doc, LEFT, y, RIGHT, y);

  columnRules(doc, top, y);
  return y;
}

/** Two signature rules, pinned to the foot of the sheet. */
function signatures(doc: Pdf, y: number): void {
  const bottomLimit = doc.page.height - PAGE.margin;
  const height = 36;

  let baseY = y;
  if (y + height + 12 > bottomLimit) {
    doc.addPage();
    baseY = PAGE.margin;
  }
  const currentBottomLimit = doc.page.height - PAGE.margin;
  const ruleY = Math.max(baseY + height, currentBottomLimit - height);

  const width = 150;
  const slots: [number, string][] = [
    [LEFT, 'Recovered by (signature)'],
    [RIGHT - width, 'Received in office'],
  ];
  doc.font('Helvetica').fontSize(FONT.signature).fillColor(PRINT_BLACK);
  for (const [x, label] of slots) {
    line(doc, x, ruleY, x + width, ruleY);
    doc.text(label, x, ruleY + 3, { width, align: 'center', lineBreak: false });
  }
}

/** The document's own name, and the note stamped along the foot of every page. */
/**
 * Full-black footer/page numbering.
 *
 * This intentionally lives in the challan renderer instead of using the shared
 * paginate helper so a gray/muted global PDF theme cannot make the footer fade
 * on paper. createPdf already buffers pages because the existing renderer
 * paginates after all content has been drawn.
 */
function paginatePrintSafe(doc: Pdf, footer: string): void {
  // IMPORTANT: the footer must stay INSIDE PDFKit's printable content box.
  // Writing below (page.height - PAGE.margin) makes PDFKit auto-add a page.
  // That was the reason 8 challan pages became 16 pages with footer-only pages.
  const range = doc.bufferedPageRange();
  const totalPages = range.count;
  const footerFontSize = 7.5;
  const footerTextHeight = 9;
  const pageNumberWidth = 58;

  for (let offset = 0; offset < totalPages; offset += 1) {
    doc.switchToPage(range.start + offset);

    // rows() already stops 24pt before the normal bottom limit. Use that
    // reserved space for a footer rule + text, all above the bottom margin.
    const bottomLimit = doc.page.height - PAGE.margin;
    const footerRuleY = bottomLimit - 17;
    const footerTextY = footerRuleY + 4;

    // A fixed-position vector rule cannot trigger PDFKit pagination.
    line(doc, LEFT, footerRuleY, RIGHT, footerRuleY, 0.8);

    doc.save();
    doc.font('Helvetica').fontSize(footerFontSize).fillColor(PRINT_BLACK);

    // Generated date/time and document scope stay on the left.
    doc.text(footer, LEFT, footerTextY, {
      width: PAGE.width - pageNumberWidth - 8,
      height: footerTextHeight,
      align: 'left',
      lineBreak: false,
      ellipsis: true,
    });

    // Page number is independently right-aligned, so it never collides with
    // the generated-at text and never wraps onto another page.
    doc.text(`Page ${offset + 1}/${totalPages}`, RIGHT - pageNumberWidth, footerTextY, {
      width: pageNumberWidth,
      height: footerTextHeight,
      align: 'right',
      lineBreak: false,
    });
    doc.restore();
  }
}

function titles(challan: RecoveryChallan, printed: RecoveryChallanSheet[]): { title: string; footer: string } {
  const only = printed.length === 1 ? printed[0] : undefined;
  const scope = only ? only.area.name : `${printed.length} rounds`;
  return {
    title: only ? `Recovery Challan - ${only.area.name}` : `Recovery Challans - ${printed.length} rounds`,
    footer: `${challan.business.name} | ${scope} | Generated ${formatDateTime(
      challan.generatedAt,
      challan.business.timezone,
    )}`,
  };
}

/** The sheets worth printing: those with somebody on them to call on. */
export function printableSheets(challan: RecoveryChallan): RecoveryChallanSheet[] {
  return challan.sheets.filter((sheet) => sheet.lines.length > 0);
}

export async function renderRecoveryChallanPdf(challan: RecoveryChallan): Promise<Buffer> {
  const printed = printableSheets(challan);
  const { title, footer } = titles(challan, printed);
  const doc = createPdf(title, challan.business.name);

  if (printed.length === 0) {
    // Either no round matched, or every round that did has nobody owing. Still
    // a valid document — printing the explanation is better than an error for
    // something a filter can produce.
    const y = header(doc, challan.business, 'Recovery Challan');
    doc.font('Helvetica-Oblique').fontSize(FONT.note).fillColor(PRINT_BLACK);
    doc.text(
      challan.sheets.length === 0
        ? 'No active round matches this selection.'
        : 'Nothing to collect: no customer on the selected rounds has an outstanding balance.',
      LEFT,
      y + 10,
      { width: PAGE.width, align: 'center', lineBreak: false },
    );
  } else {
    printed.forEach((sheet, index) => {
      // Every round starts its own page: these are handed to different people,
      // so two rounds sharing a sheet of paper would have to be cut in half.
      if (index > 0) doc.addPage();

      let y = header(doc, challan.business, 'Recovery Challan');
      y = sheetFacts(doc, challan.business, sheet, challan.generatedAt, y);
      y = rows(doc, challan.business, sheet, y);
      signatures(doc, y);
    });
  }

  paginatePrintSafe(doc, footer);

  return toBuffer(doc);
}
