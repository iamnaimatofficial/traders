/** How a person is paid, and the words for it. Shared by the user editor, the user list and payroll. */

export type SalaryType = 'FIXED' | 'COMMISSION' | 'SALARY_COMMISSION';

export const SALARY_TYPE_LABELS: Record<SalaryType, string> = {
  FIXED: 'Salary only',
  COMMISSION: 'Commission only',
  SALARY_COMMISSION: 'Salary + incentive',
};

export const paysSalary = (type: SalaryType): boolean => type !== 'COMMISSION';
export const paysCommission = (type: SalaryType): boolean => type !== 'FIXED';

/** "2% sales, 4% recovery", naming only what they are paid for. Empty for a salary alone. */
export function ratesText(pay: { salaryType: SalaryType; commissionRate: string; recoveryRate: string }): string {
  if (!paysCommission(pay.salaryType)) return '';
  return [
    Number(pay.commissionRate) > 0 ? `${pay.commissionRate}% sales` : null,
    Number(pay.recoveryRate) > 0 ? `${pay.recoveryRate}% recovery` : null,
  ]
    .filter(Boolean)
    .join(', ');
}
