import { ICON, INK, PAGE, PRINT, createPdf, drawIcon, paginate, toBuffer, tryImage, type Pdf } from './pdf.js';
import { formatDate, formatDateTime, formatMoney } from './format.js';
import { heightOfText, placeText, type TextStyle } from './pdf-text.js';
import { URDU } from './urdu-text.js';
import type { StatementDocument } from './ledger-document.service.js';

/**
 * The account statement PDF.
 *
 * Built to be read by someone who is not an accountant: the page says in words
 * whether the account owes or is owed, every column is named for what it is
 * ("Charges", "Payments"), and a line at the foot explains the one convention a
 * reader could trip on — a minus sign on the balance means the account is in
 * credit. Black on white throughout, like every other printable here, so it
 * survives a photocopier and a thermal-quality office printer alike.
 *
 * Renders a finished `StatementDocument` and nothing else: no database access,
 * no arithmetic beyond laying out strings the service computed.
 */

const LEFT = PAGE.margin;
const RIGHT = PAGE.margin + PAGE.width;

/** Widths sum to the usable page width (511.28pt on A4). */
export const STATEMENT_COLUMNS = [
  { key: 'date', label: 'Date', width: 58, align: 'left' },
  { key: 'description', label: 'Description', width: 152, align: 'left' },
  { key: 'reference', label: 'Reference', width: 64, align: 'left' },
  { key: 'charge', label: 'Charges', width: 72, align: 'right' },
  { key: 'payment', label: 'Payments', width: 72, align: 'right' },
  { key: 'balance', label: 'Balance', width: 93.28, align: 'right' },
] as const;

const EDGES: number[] = STATEMENT_COLUMNS.reduce<number[]>((edges, column) => [...edges, (edges.at(-1) ?? LEFT) + column.width], [LEFT]);
const PAD = 4;
const HEAD_HEIGHT = 20;
const MIN_ROW = 18;

function line(doc: Pdf, x1: number, y1: number, x2: number, y2: number): void {
  doc.save().lineWidth(0.6).strokeColor(INK.line).moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
}

function box(doc: Pdf, x: number, y: number, w: number, h: number): void {
  doc.save().lineWidth(0.6).strokeColor(INK.line).rect(x, y, w, h).stroke().restore();
}

function header(doc: Pdf, statement: StatementDocument): number {
  const top = PAGE.margin;
  const pad = 8;
  const titleWidth = 160;
  const titleX = RIGHT - titleWidth;
  let textLeft = LEFT + pad;

  if (statement.business.logo && tryImage(doc, statement.business.logo, LEFT + pad, top + pad, [46, 46])) {
    textLeft = LEFT + pad + 56;
  }
  const textWidth = titleX - textLeft - pad;

  placeText(doc, statement.business.name, { font: 'Helvetica-Bold', size: 15, color: INK.text }, textLeft, top + pad, { width: textWidth });

  doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
  const contact: { icon: string; text: string }[] = [];
  if (statement.business.address) contact.push({ icon: ICON.pin, text: statement.business.address });
  if (statement.business.phones.length > 0) contact.push({ icon: ICON.phone, text: statement.business.phones.join('  ·  ') });

  let contactY = doc.y + 3;
  for (const row of contact) {
    drawIcon(doc, row.icon, textLeft, contactY + 0.6, 7.5, INK.muted);
    placeText(doc, row.text, { font: 'Helvetica', size: 8, color: INK.muted }, textLeft + 11.5, contactY, { width: textWidth - 11.5 });
    contactY = doc.y + 1.5;
  }

  const bottom = Math.max(doc.y, top + pad + 46) + pad;
  const height = bottom - top;
  box(doc, LEFT, top, PAGE.width, height);
  line(doc, titleX, top, titleX, bottom);

  doc.font('Helvetica-Bold').fontSize(13).fillColor(INK.text);
  doc.text('Account Statement', titleX, top + height / 2 - 14, { width: titleWidth, align: 'center', lineBreak: false });
  doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
  doc.text(statement.periodLabel, titleX + 6, top + height / 2 + 4, {
    width: titleWidth - 12,
    align: 'center',
    lineBreak: false,
    ellipsis: true,
  });

  return bottom + 12;
}

interface Fact {
  label: string;
  value: string;
  strong?: boolean;
}

function facts(doc: Pdf, rows: Fact[], x: number, y: number, width: number, labelWidth: number): number {
  let cursor = y;
  for (const row of rows) {
    doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
    doc.text(row.label, x, cursor + (row.strong ? 1 : 0), { width: labelWidth, lineBreak: false });
    const style: TextStyle = { font: row.strong ? 'Helvetica-Bold' : 'Helvetica', size: row.strong ? 10 : 8.5, color: INK.text };
    placeText(doc, row.value, style, x + labelWidth, cursor, { width: width - labelWidth });
    cursor = Math.max(doc.y + 1, cursor + 14);
  }
  return cursor;
}

function parties(doc: Pdf, s: StatementDocument, y: number): number {
  const tz = s.business.timezone;
  const left: Fact[] = [
    { label: s.partyLabel, value: s.name, strong: true },
    ...(s.code ? [{ label: 'Customer ID', value: s.code }] : []),
    ...(s.contact ? [{ label: 'Contact', value: s.contact }] : []),
    ...(s.phone ? [{ label: 'Phone', value: s.phone }] : []),
    ...(s.address ? [{ label: 'Address', value: s.address }] : []),
    ...(s.route ? [{ label: 'Route', value: s.route }] : []),
  ];
  const right: Fact[] = [
    { label: 'Statement date', value: formatDate(s.generatedAt, tz) },
    { label: 'Currency', value: s.business.currency },
    ...(s.creditLimit ? [{ label: 'Credit limit', value: formatMoney(s.creditLimit) }] : []),
  ];
  const rightWidth = 190;
  const rightX = RIGHT - rightWidth;
  const a = facts(doc, left, LEFT, y, rightX - LEFT - 16, 62);
  const b = facts(doc, right, rightX, y, rightWidth, 80);
  return Math.max(a, b) + 6;
}

/** What the closing balance means, in a sentence. */
function standing(s: StatementDocument): string {
  const closing = s.closingBalance;
  const amount = formatMoney(closing.replace('-', ''));
  const cur = s.business.currency;
  // The sentence is in English, and the account's name in Urdu is printed above it already.
  const name = URDU.test(s.name) ? `this ${s.party}` : s.name;
  if (Number(closing) === 0) return `Account settled — nothing is owed either way.`;
  if (s.party === 'customer') {
    return Number(closing) > 0
      ? `Amount due from ${name}: ${cur} ${amount}`
      : `${name} is in credit by ${cur} ${amount} (paid in advance).`;
  }
  return Number(closing) > 0
    ? `Amount we owe ${name}: ${cur} ${amount}`
    : `${name} holds ${cur} ${amount} of ours (paid in advance).`;
}

function summary(doc: Pdf, s: StatementDocument, y: number): number {
  const cells: { label: string; value: string; strong?: boolean }[] = [
    { label: 'Opening balance', value: formatMoney(s.openingBalance) },
    { label: 'Total charges', value: formatMoney(s.totalCharges) },
    { label: 'Total payments', value: formatMoney(s.totalPayments) },
    { label: 'Closing balance', value: formatMoney(s.closingBalance), strong: true },
  ];
  const w = PAGE.width / cells.length;
  const h = 38;
  box(doc, LEFT, y, PAGE.width, h);
  cells.forEach((cell, index) => {
    const x = LEFT + index * w;
    if (index > 0) line(doc, x, y, x, y + h);
    doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
    doc.text(cell.label.toUpperCase(), x + 8, y + 7, { width: w - 16, lineBreak: false });
    doc.font(cell.strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(cell.strong ? 12 : 11).fillColor(INK.text);
    doc.text(cell.value, x + 8, y + 19, { width: w - 16, lineBreak: false });
  });

  doc.font('Helvetica-Bold').fontSize(9).fillColor(INK.text);
  doc.text(standing(s), LEFT, y + h + 8, { width: PAGE.width });
  return doc.y + 10;
}

function tableHead(doc: Pdf, y: number): number {
  line(doc, LEFT, y, RIGHT, y);
  doc.font('Helvetica-Bold').fontSize(7.5).fillColor(INK.text);
  STATEMENT_COLUMNS.forEach((column, index) => {
    doc.text(column.label.toUpperCase(), (EDGES[index] ?? LEFT) + PAD, y + 7, {
      width: column.width - PAD * 2,
      align: column.align,
      lineBreak: false,
    });
  });
  line(doc, LEFT, y + HEAD_HEIGHT, RIGHT, y + HEAD_HEIGHT);
  return y + HEAD_HEIGHT;
}

function columnRules(doc: Pdf, top: number, bottom: number): void {
  for (const x of EDGES) line(doc, x, top, x, bottom);
}

function cell(doc: Pdf, index: number, text: string, y: number, wrap = false): void {
  const column = STATEMENT_COLUMNS[index]!;
  doc.text(text, (EDGES[index] ?? LEFT) + PAD, y, {
    width: column.width - PAD * 2,
    align: column.align,
    lineBreak: wrap,
    ellipsis: !wrap,
  });
}

/** The note under an entry. */
const NOTE_TEXT: TextStyle = { font: 'Helvetica-Oblique', size: 7, color: INK.muted };

function table(doc: Pdf, s: StatementDocument, startY: number): number {
  const tz = s.business.timezone;
  const limit = doc.page.height - PAGE.margin - PRINT.footerReserve - 6;
  let top = startY;
  let y = tableHead(doc, top);

  const breakPage = () => {
    columnRules(doc, top, y);
    doc.addPage();
    top = PAGE.margin;
    y = tableHead(doc, top);
  };

  const row = (cells: string[], opts: { bold?: boolean; notes?: string | null } = {}) => {
    doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    const descWidth = STATEMENT_COLUMNS[1].width - PAD * 2;
    const descHeight = doc.heightOfString(cells[1] ?? '', { width: descWidth });
    const notesHeight = opts.notes ? heightOfText(doc, opts.notes, NOTE_TEXT, descWidth) : 0;
    const height = Math.max(MIN_ROW, descHeight + notesHeight + 10);
    if (y + height > limit) breakPage();

    doc.fillColor(INK.text).font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8);
    cells.forEach((text, index) => {
      if (text) cell(doc, index, text, y + 5, index === 1);
    });
    if (opts.notes) {
      placeText(doc, opts.notes, NOTE_TEXT, (EDGES[1] ?? LEFT) + PAD, y + 5 + descHeight, { width: descWidth, urdu: 'right' });
    }
    y += height;
    line(doc, LEFT, y, RIGHT, y);
  };

  // The line the period opens on, so the first running balance has something to follow.
  row(['', 'Balance brought forward', '', '', '', formatMoney(s.openingBalance)], { bold: true });

  for (const entry of s.entries) {
    row(
      [
        formatDate(entry.date, tz),
        entry.description,
        entry.reference,
        entry.charge ? formatMoney(entry.charge) : '',
        entry.payment ? formatMoney(entry.payment) : '',
        formatMoney(entry.balance),
      ],
      { notes: entry.notes },
    );
  }

  if (s.entries.length === 0) {
    doc.font('Helvetica-Oblique').fontSize(8).fillColor(INK.muted);
    doc.text('No entries in this period.', LEFT, y + 6, { width: PAGE.width, align: 'center', lineBreak: false });
    y += MIN_ROW;
    line(doc, LEFT, y, RIGHT, y);
  }

  row(['', 'Totals for the period', '', formatMoney(s.totalCharges), formatMoney(s.totalPayments), ''], { bold: true });
  row(['', 'Closing balance', '', '', '', formatMoney(s.closingBalance)], { bold: true });

  columnRules(doc, top, y);
  return y;
}

function notes(doc: Pdf, s: StatementDocument, y: number): void {
  const limit = doc.page.height - PAGE.margin - PRINT.footerReserve;
  const lines = [
    'How to read this statement: Charges increase what is owed on the account; Payments reduce it. ' +
      'A minus sign on a balance means the account is in credit (paid in advance).',
  ];
  if (s.dateFrom || s.dateTo) {
    lines.push(
      `Balance brought forward is the account position before ${s.periodLabel.split(' – ')[0]}. ` +
        `The balance on the account today is ${s.business.currency} ${formatMoney(s.currentBalance)}.`,
    );
  }
  doc.font('Helvetica-Oblique').fontSize(7.5).fillColor(INK.muted);
  const text = lines.join('\n');
  const height = doc.heightOfString(text, { width: PAGE.width });
  if (y + 10 + height > limit) {
    doc.addPage();
    y = PAGE.margin - 10;
  }
  doc.text(text, LEFT, y + 10, { width: PAGE.width });
}

export async function renderStatementPdf(statement: StatementDocument): Promise<Buffer> {
  const doc = createPdf(`Statement — ${statement.name}`, statement.business.name);

  let y = header(doc, statement);
  y = parties(doc, statement, y);
  y = summary(doc, statement, y);
  y = table(doc, statement, y);
  notes(doc, statement, y);

  paginate(
    doc,
    `${URDU.test(statement.business.name) ? '' : `${statement.business.name} · `}Statement generated ${formatDateTime(statement.generatedAt, statement.business.timezone)}`,
  );
  return toBuffer(doc);
}
