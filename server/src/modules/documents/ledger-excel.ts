import ExcelJS from 'exceljs';
import { formatDate } from './format.js';
import type { StatementDocument } from './ledger-document.service.js';

/**
 * The account statement spreadsheet.
 *
 * Amounts are written as numbers, not text, so a bookkeeper can re-sum a column or
 * filter the sheet; the number format decides how they read. The top of the sheet
 * says whose account it is and what period it covers, so a file that leaves the app
 * still says what it is.
 */

const NAVY = 'FF131624';
const BAND = 'FFF1F2F6';
const MUTED = 'FF5A6072';
const MONEY = '#,##0.00;-#,##0.00';

const num = (value: string | null): number | null => (value === null ? null : Number(value));

export async function renderStatementExcel(s: StatementDocument): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = s.business.name;
  workbook.created = s.generatedAt;

  const sheet = workbook.addWorksheet('Statement', {
    views: [{ state: 'frozen', ySplit: 11 }],
    pageSetup: {
      paperSize: 9,
      orientation: 'portrait',
      fitToPage: true,
      fitToWidth: 1,
      fitToHeight: 0,
      printTitlesRow: '11:11',
      margins: { left: 0.58, right: 0.58, top: 0.58, bottom: 0.58, header: 0.25, footer: 0.25 },
    },
  });
  sheet.columns = [
    { width: 14 }, { width: 34 }, { width: 16 }, { width: 16 }, { width: 16 }, { width: 18 }, { width: 22 }, { width: 22 },
  ];

  const put = (row: number, col: number, value: string | number | null, font: Partial<ExcelJS.Font> = {}) => {
    const cell = sheet.getCell(row, col);
    cell.value = value;
    cell.font = { size: 10, ...font };
    return cell;
  };

  put(1, 1, s.business.name, { bold: true, size: 14, color: { argb: NAVY } });
  put(2, 1, [s.business.address, s.business.phones.join(' · ')].filter(Boolean).join('   '), { color: { argb: MUTED }, size: 9 });
  put(3, 1, 'Account Statement', { bold: true, size: 12, color: { argb: NAVY } });

  const facts: [string, string][] = [
    [s.partyLabel, s.name],
    ...(s.code ? ([['Customer ID', s.code]] as [string, string][]) : []),
    ...(s.contact ? ([['Contact', s.contact]] as [string, string][]) : []),
    ...(s.phone ? ([['Phone', s.phone]] as [string, string][]) : []),
    ...(s.address ? ([['Address', s.address]] as [string, string][]) : []),
    ...(s.route ? ([['Route', s.route]] as [string, string][]) : []),
    ['Period', s.periodLabel],
    ['Currency', s.business.currency],
  ];
  // Facts in two columns of the header so the block stays within the table's rows.
  facts.slice(0, 4).forEach(([k, v], i) => {
    put(4 + i, 1, k, { color: { argb: MUTED } });
    put(4 + i, 2, v, { bold: i === 0 });
  });
  facts.slice(4, 8).forEach(([k, v], i) => {
    put(4 + i, 4, k, { color: { argb: MUTED } });
    put(4 + i, 5, v);
  });

  // Figures that matter, up front.
  put(8, 1, 'Opening balance', { color: { argb: MUTED } });
  put(8, 2, Number(s.openingBalance)).numFmt = MONEY;
  put(8, 4, 'Total charges', { color: { argb: MUTED } });
  put(8, 5, Number(s.totalCharges)).numFmt = MONEY;
  put(9, 1, 'Total payments', { color: { argb: MUTED } });
  put(9, 2, Number(s.totalPayments)).numFmt = MONEY;
  put(9, 4, 'Closing balance', { bold: true });
  put(9, 5, Number(s.closingBalance), { bold: true }).numFmt = MONEY;
  put(10, 1, 'A minus sign on a balance means the account is in credit (paid in advance).', { italic: true, size: 9, color: { argb: MUTED } });

  const headers = ['Date', 'Description', 'Reference', 'Charges', 'Payments', 'Balance', 'Notes', 'Recorded by'];
  headers.forEach((h, i) => {
    const cell = put(11, i + 1, h, { bold: true, color: { argb: 'FFFFFFFF' } });
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: NAVY } };
    cell.alignment = { horizontal: i >= 3 && i <= 5 ? 'right' : 'left', vertical: 'middle' };
  });
  sheet.getRow(11).height = 20;

  let r = 12;
  const line = (cells: (string | number | null)[], bold = false) => {
    cells.forEach((value, i) => {
      const cell = put(r, i + 1, value, { bold });
      if (i >= 3 && i <= 5) {
        cell.numFmt = MONEY;
        cell.alignment = { horizontal: 'right' };
      }
      if (bold) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: BAND } };
    });
    r += 1;
  };

  line(['', 'Balance brought forward', '', null, null, Number(s.openingBalance), '', ''], true);
  for (const e of s.entries) {
    line([
      formatDate(e.date, s.business.timezone),
      e.description,
      e.reference,
      num(e.charge),
      num(e.payment),
      Number(e.balance),
      e.notes ?? '',
      e.recordedBy,
    ]);
  }
  line(['', 'Totals for the period', '', Number(s.totalCharges), Number(s.totalPayments), null, '', ''], true);
  line(['', 'Closing balance', '', null, null, Number(s.closingBalance), '', ''], true);

  const written = await workbook.xlsx.writeBuffer();
  return Buffer.from(written as ArrayBuffer);
}
