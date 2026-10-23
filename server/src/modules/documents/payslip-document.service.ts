import { amountInWords } from '../../utils/amount-in-words.js';
import { toDecimal } from '../../utils/numeric.js';
import { getPayslip, monthLabel } from '../payroll/payroll.service.js';
import { safeSlug } from './format.js';
import { currencyWords, loadBusiness } from './invoice-document.service.js';
import type { InvoiceDocumentBusiness } from './invoice-document.service.js';

/**
 * The payslip DTO.
 *
 * Everything on a payslip is already stored on the payslip — the name, the base
 * salary, every line — so this only arranges it for printing: earnings on one side,
 * deductions on the other, the totals, and the net figure in words. It never
 * recomputes a figure, so the screen, the PDF and the expense recorded when it was
 * paid cannot disagree.
 */

export interface PayslipDocumentLine {
  /** Words for the line, with its kind when the title does not already say it. */
  description: string;
  amount: string;
}

export interface PayslipDocument {
  business: InvoiceDocumentBusiness;
  number: string;
  status: 'UNPAID' | 'PAID' | 'CANCELLED';
  /** CANCELLED, when the payslip has been withdrawn, so a reprint cannot pass for a live one. */
  voidLabel: string | null;
  periodMonth: string;
  periodLabel: string;
  employee: { name: string; role: string | null; cnic: string | null };
  earnings: PayslipDocumentLine[];
  deductions: PayslipDocumentLine[];
  totalEarnings: string;
  totalDeductions: string;
  netSalary: string;
  amountInWords: string;
  paidAt: Date | null;
  paidMethod: string | null;
  paidReference: string | null;
  notes: string | null;
  preparedBy: string;
  generatedAt: Date;
  filename: string;
}

const KIND_LABEL = { BONUS: 'Bonus', COMMISSION: 'Commission', ALLOWANCE: 'Allowance', DEDUCTION: 'Deduction' } as const;

/** "Eid bonus" already says Bonus; "Sales" under Commission needs it said. */
function describe(kind: keyof typeof KIND_LABEL, title: string): string {
  return title.toLowerCase().includes(KIND_LABEL[kind].toLowerCase()) ? title : `${title} (${KIND_LABEL[kind].toLowerCase()})`;
}

export async function buildPayslipDocument(payslipId: string): Promise<PayslipDocument> {
  const [payslip, business] = await Promise.all([getPayslip(payslipId), loadBusiness()]);
  const words = currencyWords(business.currency);

  const earnings: PayslipDocumentLine[] = [];
  // A commission-only employee has no base salary, and printing "Basic salary 0.00"
  // above their commission would be a line that says nothing.
  if (toDecimal(payslip.baseSalary).gt(0)) earnings.push({ description: 'Basic salary', amount: payslip.baseSalary });
  const deductions: PayslipDocumentLine[] = [];
  for (const line of payslip.lines) {
    const target = line.kind === 'DEDUCTION' ? deductions : earnings;
    target.push({ description: describe(line.kind, line.title), amount: line.amount });
  }

  return {
    business,
    number: payslip.number,
    status: payslip.status,
    voidLabel: payslip.status === 'CANCELLED' ? 'CANCELLED' : null,
    periodMonth: payslip.periodMonth,
    periodLabel: monthLabel(payslip.periodMonth),
    employee: { name: payslip.employeeName, role: payslip.employeeRole, cnic: payslip.employeeCnic },
    earnings,
    deductions,
    totalEarnings: toDecimal(payslip.baseSalary).add(toDecimal(payslip.additions)).toString(),
    totalDeductions: payslip.deductions,
    netSalary: payslip.netSalary,
    amountInWords: amountInWords(payslip.netSalary, {
      currencyName: words.name,
      ...(words.fraction ? { fractionName: words.fraction } : {}),
    }),
    paidAt: payslip.paidAt ? new Date(payslip.paidAt) : null,
    paidMethod: payslip.paidMethod,
    paidReference: payslip.paidReference,
    notes: payslip.notes,
    preparedBy: payslip.createdByName,
    generatedAt: new Date(),
    filename: `payslip-${safeSlug(payslip.number)}-${safeSlug(payslip.employeeName)}.pdf`,
  };
}
