import { ICON, INK, PAGE, createPdf, drawIcon, paginate, toBuffer, tryImage, watermark } from './pdf.js';
import type { Pdf } from './pdf.js';
import { formatDate, formatDateTime, formatMoney } from './format.js';
import type { PayslipDocument, PayslipDocumentLine } from './payslip-document.service.js';

/**
 * The payslip PDF.
 *
 * One page, black on white like every printable here. Earnings sit on the left and
 * deductions on the right, each with its own total, then the net salary in figures
 * and words, then the status. The foot of the page is the signature block: the
 * employee signs for receipt, the person who prepared it is named, and a third line
 * is for whoever authorises the payment — each with a date line, so a printed copy
 * can be signed and filed.
 *
 * Renders a finished `PayslipDocument` and nothing else: no database access and no
 * arithmetic beyond laying out the strings the service produced.
 */

const LEFT = PAGE.margin;
const RIGHT = PAGE.margin + PAGE.width;
const GAP = 14;
const HALF = (PAGE.width - GAP) / 2;
const ROW = 19;
const PAD = 6;

function line(doc: Pdf, x1: number, y1: number, x2: number, y2: number, width = 0.6): void {
  doc.save().lineWidth(width).strokeColor(INK.line).moveTo(x1, y1).lineTo(x2, y2).stroke().restore();
}

function box(doc: Pdf, x: number, y: number, w: number, h: number, width = 0.6): void {
  doc.save().lineWidth(width).strokeColor(INK.line).rect(x, y, w, h).stroke().restore();
}

function header(doc: Pdf, payslip: PayslipDocument): number {
  const top = PAGE.margin;
  const pad = 8;
  const titleWidth = 160;
  const titleX = RIGHT - titleWidth;
  let textLeft = LEFT + pad;

  if (payslip.business.logo && tryImage(doc, payslip.business.logo, LEFT + pad, top + pad, [46, 46])) {
    textLeft = LEFT + pad + 56;
  }
  const textWidth = titleX - textLeft - pad;

  doc.fillColor(INK.text).font('Helvetica-Bold').fontSize(15);
  doc.text(payslip.business.name, textLeft, top + pad, { width: textWidth });

  doc.font('Helvetica').fontSize(8).fillColor(INK.muted);
  const contact: { icon: string; text: string }[] = [];
  if (payslip.business.address) contact.push({ icon: ICON.pin, text: payslip.business.address });
  if (payslip.business.phones.length > 0) contact.push({ icon: ICON.phone, text: payslip.business.phones.join('  ·  ') });
  let contactY = doc.y + 3;
  for (const row of contact) {
    drawIcon(doc, row.icon, textLeft, contactY + 0.6, 7.5, INK.muted);
    doc.text(row.text, textLeft + 11.5, contactY, { width: textWidth - 11.5 });
    contactY = doc.y + 1.5;
  }

  const bottom = Math.max(doc.y, top + pad + 46) + pad;
  const height = bottom - top;
  box(doc, LEFT, top, PAGE.width, height);
  line(doc, titleX, top, titleX, bottom);

  doc.font('Helvetica-Bold').fontSize(14).fillColor(INK.text);
  doc.text('PAYSLIP', titleX, top + height / 2 - 15, { width: titleWidth, align: 'center', lineBreak: false });
  doc.font('Helvetica').fontSize(9).fillColor(INK.muted);
  doc.text(payslip.periodLabel, titleX + 6, top + height / 2 + 3, { width: titleWidth - 12, align: 'center', lineBreak: false });

  return bottom + 14;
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
    doc.font(row.strong ? 'Helvetica-Bold' : 'Helvetica').fontSize(row.strong ? 10 : 8.5).fillColor(INK.text);
    doc.text(row.value, x + labelWidth, cursor, { width: width - labelWidth });
    cursor = Math.max(doc.y + 1, cursor + 14);
  }
  return cursor;
}

function parties(doc: Pdf, payslip: PayslipDocument, y: number): number {
  const tz = payslip.business.timezone;
  const left: Fact[] = [
    { label: 'Employee', value: payslip.employee.name, strong: true },
    ...(payslip.employee.role ? [{ label: 'Role', value: payslip.employee.role }] : []),
    ...(payslip.employee.cnic ? [{ label: 'CNIC', value: payslip.employee.cnic }] : []),
  ];
  const right: Fact[] = [
    { label: 'Payslip no.', value: payslip.number, strong: true },
    { label: 'Pay period', value: payslip.periodLabel },
    { label: 'Issued', value: formatDate(payslip.generatedAt, tz) },
  ];
  const rightWidth = 200;
  const rightX = RIGHT - rightWidth;
  const a = facts(doc, left, LEFT, y, rightX - LEFT - 16, 56);
  const b = facts(doc, right, rightX, y, rightWidth, 70);
  return Math.max(a, b) + 8;
}

/** Earnings and deductions side by side, each in a box with its own total. */
function tables(doc: Pdf, payslip: PayslipDocument, startY: number): number {
  const currency = payslip.business.currency;
  const rows = Math.max(payslip.earnings.length, payslip.deductions.length, 1);
  const amountWidth = 78;

  const drawSide = (x: number, title: string, lines: PayslipDocumentLine[], total: string, totalLabel: string): void => {
    const headY = startY;
    const bodyTop = headY + ROW;
    const bodyHeight = rows * ROW;
    const totalTop = bodyTop + bodyHeight;
    const height = ROW + bodyHeight + ROW;

    box(doc, x, headY, HALF, height);
    line(doc, x, bodyTop, x + HALF, bodyTop);
    line(doc, x, totalTop, x + HALF, totalTop);
    line(doc, x + HALF - amountWidth, headY, x + HALF - amountWidth, headY + height);

    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK.text);
    doc.text(title, x + PAD, headY + 6, { width: HALF - amountWidth - PAD * 2, lineBreak: false });
    doc.text(`Amount (${currency})`, x + HALF - amountWidth + 2, headY + 6, { width: amountWidth - PAD, align: 'right', lineBreak: false });

    lines.forEach((entry, index) => {
      const y = bodyTop + index * ROW + 5;
      doc.font('Helvetica').fontSize(8.5).fillColor(INK.text);
      doc.text(entry.description, x + PAD, y, { width: HALF - amountWidth - PAD * 2, height: ROW - 4, lineBreak: false, ellipsis: true });
      doc.text(formatMoney(entry.amount), x + HALF - amountWidth + 2, y, { width: amountWidth - PAD, align: 'right', lineBreak: false });
    });

    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(INK.text);
    doc.text(totalLabel, x + PAD, totalTop + 6, { width: HALF - amountWidth - PAD * 2, lineBreak: false });
    doc.text(formatMoney(total), x + HALF - amountWidth + 2, totalTop + 6, { width: amountWidth - PAD, align: 'right', lineBreak: false });
  };

  drawSide(LEFT, 'EARNINGS', payslip.earnings, payslip.totalEarnings, 'Total earnings');
  drawSide(LEFT + HALF + GAP, 'DEDUCTIONS', payslip.deductions, payslip.totalDeductions, 'Total deductions');

  return startY + ROW * (rows + 2) + 14;
}

function net(doc: Pdf, payslip: PayslipDocument, y: number): number {
  const height = 52;
  box(doc, LEFT, y, PAGE.width, height, 1.1);

  doc.font('Helvetica-Bold').fontSize(9).fillColor(INK.text);
  doc.text('NET SALARY PAYABLE', LEFT + 10, y + 9, { width: 200, lineBreak: false });
  doc.font('Helvetica-Bold').fontSize(18).fillColor(INK.text);
  doc.text(`${payslip.business.currency} ${formatMoney(payslip.netSalary)}`, LEFT + 10, y + 7, {
    width: PAGE.width - 20,
    align: 'right',
    lineBreak: false,
  });
  doc.font('Helvetica').fontSize(8.5).fillColor(INK.text);
  doc.text(payslip.amountInWords, LEFT + 10, y + 32, { width: PAGE.width - 20, lineBreak: false, ellipsis: true });
  return y + height + 12;
}

/** Whether it has been paid, in words — and, if so, when and how. */
function status(doc: Pdf, payslip: PayslipDocument, y: number): number {
  const tz = payslip.business.timezone;
  const stamp = payslip.status === 'PAID' ? 'PAID' : payslip.status === 'CANCELLED' ? 'CANCELLED' : 'UNPAID';
  const stampWidth = 74;

  box(doc, LEFT, y, stampWidth, 24, 1.1);
  doc.font('Helvetica-Bold').fontSize(11).fillColor(INK.text);
  doc.text(stamp, LEFT, y + 7, { width: stampWidth, align: 'center', lineBreak: false });

  const detail =
    payslip.status === 'PAID'
      ? [
          `Paid on ${payslip.paidAt ? formatDateTime(payslip.paidAt, tz) : '—'}`,
          payslip.paidMethod ? `by ${payslip.paidMethod}` : null,
          payslip.paidReference ? `(ref. ${payslip.paidReference})` : null,
        ]
          .filter(Boolean)
          .join(' ')
      : payslip.status === 'CANCELLED'
        ? 'This payslip was withdrawn and is not payable.'
        : 'Not yet paid.';
  doc.font('Helvetica').fontSize(8.5).fillColor(INK.text);
  doc.text(detail, LEFT + stampWidth + 12, y + 8, { width: PAGE.width - stampWidth - 12, lineBreak: false, ellipsis: true });

  return y + 24 + 12;
}

function notes(doc: Pdf, payslip: PayslipDocument, y: number): number {
  if (!payslip.notes) return y;
  doc.font('Helvetica-Bold').fontSize(8).fillColor(INK.muted).text('Notes', LEFT, y, { lineBreak: false });
  doc.font('Helvetica').fontSize(8.5).fillColor(INK.text).text(payslip.notes, LEFT, y + 11, { width: PAGE.width });
  return doc.y + 10;
}

/**
 * The signature block, pinned to the foot of the page.
 *
 * Three signatures, each with a date line: the employee, for receipt; the person who
 * prepared the payslip, named in print above the line; and whoever authorises the
 * payment. The wording above the employee's line is what they are signing for.
 */
function signatures(doc: Pdf, payslip: PayslipDocument, contentBottom: number): void {
  const blockHeight = 92;
  let bottomLimit = doc.page.height - PAGE.margin - 26;
  let top = Math.max(contentBottom, bottomLimit - blockHeight);

  if (contentBottom + blockHeight > bottomLimit) {
    doc.addPage();
    bottomLimit = doc.page.height - PAGE.margin - 26;
    top = bottomLimit - blockHeight;
  }

  doc.font('Helvetica').fontSize(8).fillColor(INK.text);
  doc.text('I acknowledge that I have received the net salary stated above, in full.', LEFT, top, {
    width: PAGE.width,
    lineBreak: false,
  });

  const width = 150;
  const ruleY = top + 54;
  const slots: { x: number; label: string; above?: string }[] = [
    { x: LEFT, label: 'Employee signature' },
    { x: LEFT + (PAGE.width - width) / 2, label: 'Prepared by', above: payslip.preparedBy },
    { x: RIGHT - width, label: 'Authorised signature' },
  ];
  for (const slot of slots) {
    if (slot.above) {
      doc.font('Helvetica').fontSize(8.5).fillColor(INK.text);
      doc.text(slot.above, slot.x, ruleY - 14, { width, align: 'center', lineBreak: false, ellipsis: true });
    }
    line(doc, slot.x, ruleY, slot.x + width, ruleY);
    doc.font('Helvetica').fontSize(7.5).fillColor(INK.muted);
    doc.text(slot.label, slot.x, ruleY + 4, { width, align: 'center', lineBreak: false });
    // And a line for the date it was signed.
    doc.text('Date:', slot.x, ruleY + 22, { width: 28, lineBreak: false });
    line(doc, slot.x + 28, ruleY + 30, slot.x + width, ruleY + 30, 0.4);
  }
}

export async function renderPayslipPdf(payslip: PayslipDocument): Promise<Buffer> {
  const doc = createPdf(`Payslip ${payslip.number} — ${payslip.employee.name}`, payslip.business.name);

  let y = header(doc, payslip);
  y = parties(doc, payslip, y);
  y = tables(doc, payslip, y);
  y = net(doc, payslip, y);
  y = status(doc, payslip, y);
  y = notes(doc, payslip, y);
  signatures(doc, payslip, y);

  paginate(
    doc,
    `${payslip.business.name} · Payslip ${payslip.number} · generated ${formatDateTime(payslip.generatedAt, payslip.business.timezone)}`,
  );
  if (payslip.voidLabel) watermark(doc, payslip.voidLabel);
  return toBuffer(doc);
}
