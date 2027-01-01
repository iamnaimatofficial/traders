import { apiFile, apiList, apiRequest } from '@/lib/api';
import type { FileResponse, Paginated } from '@/lib/api';
import type { SalaryType } from '@/features/users/pay';

/**
 * Payroll: who is paid what, what is taken off, and the payslip that says so.
 *
 * Every figure here is computed by the server and arrives as a decimal string;
 * nothing in the browser adds a line up. The create-payslip screen shows a running
 * total as a convenience while a person types, but the payslip itself is totalled
 * again on the server, and that is the number that is stored and printed.
 */

export type PayslipStatus = 'UNPAID' | 'PAID' | 'CANCELLED';
export type LineKind = 'BONUS' | 'COMMISSION' | 'ALLOWANCE' | 'DEDUCTION';

export const LINE_KIND_LABELS: Record<LineKind, string> = {
  BONUS: 'Bonus',
  COMMISSION: 'Commission',
  ALLOWANCE: 'Allowance',
  DEDUCTION: 'Deduction',
};

export const isAddition = (kind: LineKind): boolean => kind !== 'DEDUCTION';

/** One payslip fits on one page: this is how many lines it may carry. */
export const MAX_PAYSLIP_LINES = 24;

export interface PayslipLine {
  /** Present on a stored line; absent on one being typed. */
  id?: string;
  kind: LineKind;
  title: string;
  amount: string;
}

export interface PayslipSummary {
  id: string;
  number: string;
  userId: string;
  periodMonth: string;
  employeeName: string;
  employeeRole: string | null;
  salaryType: SalaryType;
  baseSalary: string;
  additions: string;
  deductions: string;
  netSalary: string;
  status: PayslipStatus;
  paidAt: string | null;
  paidMethod: string | null;
  createdAt: string;
}

export interface Payslip extends PayslipSummary {
  employeeCnic: string | null;
  notes: string | null;
  paidReference: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
  createdByName: string;
  lines: (PayslipLine & { id: string })[];
}

export interface Deduction {
  id: string;
  title: string;
  amount: string;
  active: boolean;
}

/** A percentage, what it is of, and what it comes to. */
export interface CommissionPart {
  base: string;
  rate: string;
  amount: string;
}

/** The month's commission and what it was worked out from. */
export interface Commission {
  /** `base` is `sold` less `returned`. */
  sales: CommissionPart & { sold: string; returned: string; invoiceCount: number };
  recovery: CommissionPart;
  total: string;
}

export interface EmployeePayrollRow {
  userId: string;
  name: string;
  roleName: string;
  active: boolean;
  salaryType: SalaryType;
  /** Zero for someone paid by commission alone. */
  baseSalary: string;
  commissionRate: string;
  recoveryRate: string;
  /** This month's so far. Null for someone paid a salary alone. */
  commission: Commission | null;
  deductions: Deduction[];
  /** The standing deductions that are switched on. */
  standingDeductions: string;
  payslip: PayslipSummary | null;
  /** The base salary and the commission so far, less the standing deductions: the pay before any bonus. */
  projectedNet: string;
}

export interface PayrollOverview {
  month: string;
  monthLabel: string;
  rows: EmployeePayrollRow[];
  summary: {
    employees: number;
    withPayslip: number;
    awaitingPayslip: number;
    totalNet: string;
    paidNet: string;
    unpaidNet: string;
  };
}

export interface PayslipDraft {
  userId: string;
  name: string;
  roleName: string;
  month: string;
  monthLabel: string;
  salaryType: SalaryType;
  baseSalary: string;
  standingLines: (PayslipLine & { id: string })[];
  commission: Commission | null;
  /** The commission as payslip lines, one for each part that earned something. */
  commissionLines: (PayslipLine & { id: string })[];
  /** The month is not over, so the commission is only what it has come to so far. */
  monthOpen: boolean;
  existing: PayslipSummary | null;
}

export interface PayslipsQuery {
  month: string;
  status: 'all' | PayslipStatus;
  search: string;
  page: number;
  pageSize: number;
}

export const payrollQueryKey = (month: string) => ['payroll', 'overview', month] as const;
export const payslipsQueryKey = (query?: Partial<PayslipsQuery>) => ['payroll', 'payslips', query ?? {}] as const;
export const payslipQueryKey = (id: string) => ['payroll', 'payslip', id] as const;
export const draftQueryKey = (userId: string, month: string) => ['payroll', 'draft', userId, month] as const;
export const payslipPdfQueryKey = (id: string) => ['payroll', 'pdf', id] as const;

export const fetchPayroll = (month: string, signal?: AbortSignal) =>
  apiRequest<PayrollOverview>('/payroll', { signal, query: { month } });

export const fetchPayslips = (query: PayslipsQuery, signal?: AbortSignal): Promise<Paginated<PayslipSummary>> =>
  apiList<PayslipSummary>('/payroll/payslips', {
    signal,
    query: { ...query, month: query.month || undefined },
  });

export const fetchPayslip = (id: string, signal?: AbortSignal) => apiRequest<Payslip>(`/payroll/payslips/${id}`, { signal });

export const fetchDraft = (userId: string, month: string, signal?: AbortSignal) =>
  apiRequest<PayslipDraft>(`/payroll/employees/${userId}/draft`, { signal, query: { month } });

export const fetchPayslipPdf = (id: string, signal?: AbortSignal): Promise<FileResponse> =>
  apiFile(`/payroll/payslips/${id}/pdf`, { signal });

export const createPayslip = (payload: { userId: string; month: string; lines: PayslipLine[]; notes?: string }) =>
  apiRequest<Payslip>('/payroll/payslips', { method: 'POST', body: payload });

export const updatePayslip = (id: string, payload: { lines?: PayslipLine[]; notes?: string }) =>
  apiRequest<Payslip>(`/payroll/payslips/${id}`, { method: 'PATCH', body: payload });

export const payPayslip = (id: string, payload: { paymentMethod: string; paidAt?: string; reference?: string }) =>
  apiRequest<Payslip>(`/payroll/payslips/${id}/pay`, { method: 'POST', body: payload });

export const unpayPayslip = (id: string) => apiRequest<Payslip>(`/payroll/payslips/${id}/unpay`, { method: 'POST' });

export const cancelPayslip = (id: string, reason?: string) =>
  apiRequest<Payslip>(`/payroll/payslips/${id}/cancel`, { method: 'POST', body: reason ? { reason } : {} });

export const fetchDeductions = (userId: string, signal?: AbortSignal) =>
  apiRequest<Deduction[]>(`/payroll/employees/${userId}/deductions`, { signal });

export const createDeduction = (userId: string, payload: { title: string; amount: string }) =>
  apiRequest<Deduction>(`/payroll/employees/${userId}/deductions`, { method: 'POST', body: payload });

export const updateDeduction = (id: string, payload: { title?: string; amount?: string; active?: boolean }) =>
  apiRequest<Deduction>(`/payroll/deductions/${id}`, { method: 'PATCH', body: payload });

export const deleteDeduction = (id: string) => apiRequest<void>(`/payroll/deductions/${id}`, { method: 'DELETE' });

export const setSalary = (userId: string, salary: string) =>
  apiRequest<{ userId: string; baseSalary: string }>(`/payroll/employees/${userId}/salary`, { method: 'PUT', body: { salary } });

/** The current month in the browser's own zone, YYYY-MM — where the screen opens. */
export function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}

/** "October 2026". */
export function monthLabel(month: string): string {
  const [year = 0, mon = 1] = month.split('-').map(Number);
  return new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(year, mon - 1, 1)));
}
