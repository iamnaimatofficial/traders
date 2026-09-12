import { ICON, INK, PAGE, createPdf, drawIcon, paginate, toBuffer, tryImage, type Pdf } from './pdf.js';
import { formatDate, formatDateTime, formatMoney } from './format.js';
import type { RecoveryChallan, RecoveryChallanLine } from '../recovery/recovery.service.js';

/**
 * The recovery challan template.
 *
 * A collector's working sheet, not a statement: it is carried, written on, and
 * signed. Everything about the layout follows from that.
 *
 *  - Three columns are empty ruled boxes rather than printed values: Recovery,
 *    Remaining Balance, and the customer's signature. They are filled in on the
 *    doorstep with a pen in one hand and the sheet against a wall.
 *  - Remaining is left to the collector rather than printed, because the only
 *    honest figure would be one that assumed the customer paid in full — and
 *    the whole point of the column is what happens when they do not. It is
 *    `Balance − Recovery`, and both of those are in front of them.
 *  - The signature is the sheet's receipt. A customer who hands over cash has
 *    nothing else to show for it until the office posts the payment, so the
 *    box sits on their own row, not at the foot of the page.
 *  - Rows are taller than the invoice's for the same reason.
 *  - The totals row leaves all three blank too, so the collector adds up what
 *    they actually took and signs against their own figure.
 *
 * Eight columns on A4 portrait is what sets the type size: the grid is sized to
 * the pen, and the print shrinks to fit around it.
 *
 * Like every renderer here it receives a DTO and nothing else: no database, no
 * arithmetic on money beyond laying out strings the service already computed.
 */

const LEFT = PAGE.margin;
const RIGHT = PAGE.margin + PAGE.width;

/**
 * Widths sum to the usable A4 portrait width (511.28pt).
 *
 * Balance keeps the widest of the money columns because it is the only one with
 * printed figures in it, and the totals row puts a whole round's outstanding
 * there — six digits and separators. The three write-in columns need room for
 * handwriting rather than for type, which is a different and smaller number.
 */
export const COLUMNS = [
  { key: 'index', label: 'S.No', width: 26, align: 'right' },
  { key: 'name', label: 'Customer Name', width: 112, align: 'left' },
  { key: 'address', label: 'Address', width: 93.28, align: 'left' },
  { key: 'lastPayment', label: 'Last Payment', width: 52, align: 'left' },
  { key: 'balance', label: 'Balance', width: 62, align: 'right' },
  { key: 'recovery', label: 'Recovery', width: 54, align: 'right' },
  { key: 'remaining', label: 'Remaining Balance', width: 54, align: 'right' },
  { key: 'signature', label: 'Customer Signature', width: 58, align: 'center' },
] as const;

type ColumnKey = (typeof COLUMNS)[number]['key'];

/** Left edge of each column, then the right edge of the table. */
const COLUMN_X: number[] = COLUMNS.reduce<number[]>((edges, column) => {
  const last = edges[edges.length - 1] ?? LEFT;
  return [...edges, last + column.width];
}, [LEFT]);

const HEAD_HEIGHT = 22;
/**
 * Taller than the invoice's rows, and deliberately not reduced along with the
 * type: three of these cells are written in by hand, and a signature needs the
 * height whatever size the printed columns are set in.
 */
const ROW_HEIGHT = 26;
const CELL_PAD = 4;

const CONTACT_ICON = 7.5;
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

function line(doc: Pdf, x1: number, y1: number, x2: number, y2: number): void {
  doc.save().lineWidth(0.6).strokeColor(INK.line).moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
}

function box(doc: Pdf, x: number, y: number, width: number, height: number): void {
  doc.save().lineWidth(0.6).strokeColor(INK.line).rect(x, y, width, height).stroke().restore();
}

function band(doc: Pdf, x: number, y: number, width: number, height: number): void {
  doc.save().fillColor(INK.band).rect(x, y, width, height).fill().restore();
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

function header(doc: Pdf, challan: RecoveryChallan): number {
  const top = PAGE.margin;
  const pad = 8;
  const titleWidth = 160;
  const titleX = RIGHT - titleWidth;
  let textLeft = LEFT + pad;

  if (challan.business.logo && tryImage(doc, challan.business.logo, LEFT + pad, top + pad, [46, 46])) {
    textLeft = LEFT + pad + 56;
  }

  const textWidth = titleX - textLeft - pad;
  doc.fillColor(INK.text).font('Helvetica-Bold').fontSize(15);
  doc.text(challan.business.name, textLeft, top + pad, { width: textWidth });

  doc.font('Helvetica').fontSize(8.5).fillColor(INK.muted);
  const contact: { icon: string; text: string }[] = [];
  if (challan.business.address) contact.push({ icon: ICON.pin, text: challan.business.address });
  if (challan.business.phones.length > 0) {
    contact.push({ icon: ICON.phone, text: challan.business.phones.join('  ·  ') });
  }

  let contactY = doc.y + 3;
  for (const row of contact) {
    drawIcon(doc, row.icon, textLeft, contactY + 0.6, CONTACT_ICON, INK.muted);
    doc.text(row.text, textLeft + CONTACT_ICON + CONTACT_ICON_GAP, contactY, {
      width: textWidth - CONTACT_ICON - CONTACT_ICON_GAP,
    });
    contactY = doc.y + 1.5;
  }

  const bottom = Math.max(doc.y, top + pad + 46) + pad;
  const height = bottom - top;

  box(doc, LEFT, top, PAGE.width, height);
  line(doc, titleX, top, titleX, bottom);

  doc.font('Helvetica-Bold').fontSize(13).fillColor(INK.text);
  doc.text('Recovery Challan', titleX, top + height / 2 - 7, {
    width: titleWidth,
    align: 'center',
    lineBreak: false,
  });

  return bottom + 10;
}

interface Fact {
  label: string;
  value: string;
  strong?: boolean;
}

/** A label/value column. Values wrap; the row advances by whichever is taller. */
function facts(doc: Pdf, rows: Fact[], x: number, y: number, width: number, labelWidth: number): number {
  let cursor = y;
  for (const row of rows) {
    doc.font('Helvetica').fontSize(8.5).fillColor(INK.muted);
    doc.text(row.label, x, cursor + (row.strong ? 1 : 0), { width: labelWidth, lineBreak: false });

    doc.font(row.strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(row.strong ? 10 : 9).fillColor(INK.text);
    doc.text(row.value, x + labelWidth, cursor, { width: width - labelWidth });

    cursor = Math.max(doc.y + 1, cursor + 14);
  }
  return cursor;
}

/** The round this sheet is for, and what it adds up to before anyone walks it. */
function routeFacts(doc: Pdf, challan: RecoveryChallan, y: number): number {
  const rightWidth = 200;
  const rightX = RIGHT - rightWidth;
  const timezone = challan.business.timezone;

  const left: Fact[] = [
    { label: 'Area', value: challan.area.name, strong: true },
    { label: 'Route day', value: DAY_LABELS[challan.area.routeDay] ?? challan.area.routeDay },
    // Omitted when the round has no active assignee. The collector's sheet
    // should not carry a field that names nobody.
    ...(challan.orderBookerName ? [{ label: 'Order Booker', value: challan.orderBookerName }] : []),
    ...(challan.area.notes ? [{ label: 'Note', value: challan.area.notes }] : []),
  ];

  const right: Fact[] = [
    { label: 'Date', value: formatDate(challan.generatedAt, timezone), strong: true },
    { label: 'Customers', value: String(challan.customerCount) },
    {
      label: 'Outstanding',
      value: `${challan.business.currency} ${formatMoney(challan.totalOutstanding)}`,
      strong: true,
    },
  ];

  const leftBottom = facts(doc, left, LEFT, y, rightX - LEFT - 16, 56);
  const rightBottom = facts(doc, right, rightX, y, rightWidth, 66);
  return Math.max(leftBottom, rightBottom) + 8;
}

function tableHead(doc: Pdf, y: number): number {
  band(doc, LEFT, y, PAGE.width, HEAD_HEIGHT);
  line(doc, LEFT, y, RIGHT, y);
  doc.font('Helvetica-Bold').fontSize(7).fillColor(INK.text);
  // Wrapped and top-aligned: three of these labels need two lines on a column
  // this narrow, and clipping a heading to "Remaining" would leave the
  // collector guessing which figure belongs in the box. No height cap — the
  // labels are fixed strings that fit the band, and a cap tight enough to be
  // worth having is tight enough to swallow a second line.
  for (const column of COLUMNS) cell(doc, column.key, column.label, y + 4, true);
  line(doc, LEFT, y + HEAD_HEIGHT, RIGHT, y + HEAD_HEIGHT);
  return y + HEAD_HEIGHT;
}

/** Closes the grid on a page: the column rules from the head down to `bottom`. */
function columnRules(doc: Pdf, top: number, bottom: number): void {
  for (const x of COLUMN_X) line(doc, x, top, x, bottom);
}

function lastPaymentLabel(line_: RecoveryChallanLine, timezone: string): string {
  // "Never" rather than a dash: it is the single most useful thing on the row
  // for deciding how hard to press, and an empty cell reads as missing data.
  return line_.lastPaymentAt ? formatDate(line_.lastPaymentAt, timezone) : 'Never';
}

function rows(doc: Pdf, challan: RecoveryChallan, startY: number): number {
  const limit = doc.page.height - PAGE.margin - 24;
  const timezone = challan.business.timezone;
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

  for (const item of challan.lines) {
    doc.font('Helvetica').fontSize(7.5).fillColor(INK.text);

    // Measured with the row's own font already selected — `heightOfString`
    // answers for whatever font is current, not the one used later.
    const nameHeight = doc.heightOfString(item.name, { width: innerWidth('name') });
    const addressHeight = doc.heightOfString(item.address ?? '', { width: innerWidth('address') });
    const rowHeight = Math.min(Math.max(ROW_HEIGHT, Math.max(nameHeight, addressHeight) + 12), maxRowHeight);

    if (y + rowHeight > limit) {
      breakPage();
      doc.font('Helvetica').fontSize(7.5).fillColor(INK.text);
    }

    cell(doc, 'index', String(item.index), y + 8);
    cell(doc, 'name', item.name, y + 7, true, rowHeight - 12);
    cell(doc, 'address', item.address ?? '—', y + 7, true, rowHeight - 12);
    cell(doc, 'lastPayment', lastPaymentLabel(item, timezone), y + 8);
    doc.font('Helvetica-Bold');
    cell(doc, 'balance', formatMoney(item.balance), y + 8);
    doc.font('Helvetica');
    // Recovery, Remaining and Signature are deliberately empty: these are the
    // boxes that get written in at the door.

    y += rowHeight;
    line(doc, LEFT, y, RIGHT, y);
  }

  if (challan.lines.length === 0) {
    doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(INK.muted);
    doc.text('No customer in this area has an outstanding balance.', LEFT, y + 8, {
      width: PAGE.width,
      align: 'center',
      lineBreak: false,
    });
    y += ROW_HEIGHT;
    line(doc, LEFT, y, RIGHT, y);
  }

  // The totals row belongs to the grid, so it is never stranded on a fresh page
  // without the head above it.
  if (y + ROW_HEIGHT > limit) breakPage();
  band(doc, LEFT, y, PAGE.width, ROW_HEIGHT);
  doc.font('Helvetica-Bold').fontSize(8).fillColor(INK.text);
  // Under Customer Name rather than Address: Address is now the narrower of the
  // two, and a three-figure round would have run the label past its edge.
  cell(doc, 'name', `Total — ${challan.customerCount} customer${challan.customerCount === 1 ? '' : 's'}`, y + 8);
  cell(doc, 'balance', formatMoney(challan.totalOutstanding), y + 8);
  // Recovery, Remaining and the signature are left blank on purpose: the
  // collector adds up what was actually taken and signs against their own
  // figure, which is the only one that can be reconciled against the cash.
  y += ROW_HEIGHT;
  line(doc, LEFT, y, RIGHT, y);

  columnRules(doc, top, y);
  return y;
}

/** Two signature rules, pinned to the foot of the last page. */
function signatures(doc: Pdf, y: number): void {
  const bottomLimit = doc.page.height - PAGE.margin;
  const height = 40;

  if (y + height + 14 > bottomLimit) doc.addPage();
  const ruleY = Math.max(y + height, bottomLimit - height);

  const width = 165;
  const slots: [number, string][] = [
    [LEFT, 'Recovered by (signature)'],
    [RIGHT - width, 'Received in office'],
  ];
  doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
  for (const [x, label] of slots) {
    line(doc, x, ruleY, x + width, ruleY);
    doc.text(label, x, ruleY + 4, { width, align: 'center', lineBreak: false });
  }
}

export async function renderRecoveryChallanPdf(challan: RecoveryChallan): Promise<Buffer> {
  const doc = createPdf(`Recovery Challan — ${challan.area.name}`, challan.business.name);

  let y = header(doc, challan);
  y = routeFacts(doc, challan, y);
  y = rows(doc, challan, y);
  signatures(doc, y);

  paginate(
    doc,
    `${challan.business.name} · ${challan.area.name} · Generated ${formatDateTime(
      challan.generatedAt,
      challan.business.timezone,
    )}`,
  );

  return toBuffer(doc);
}
