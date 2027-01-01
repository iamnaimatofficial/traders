import { SalaryType } from '@prisma/client';
import { isPositive } from '../../utils/numeric.js';

/** How a person is paid, and which figures each way uses. The one place the three types are told apart. */

export interface PayFigures {
  salaryType: SalaryType;
  salary: string;
  /** Percentage of sales. */
  commissionRate: string;
  /** Percentage of recovery. */
  recoveryRate: string;
}

export const paysSalary = (type: SalaryType): boolean => type !== SalaryType.COMMISSION;
export const paysCommission = (type: SalaryType): boolean => type !== SalaryType.FIXED;

/** The figure the chosen type cannot do without, when it is missing. */
export function payProblem(pay: PayFigures): { field: 'salary' | 'commissionRate'; message: string } | null {
  if (paysSalary(pay.salaryType) && !isPositive(pay.salary)) return { field: 'salary', message: 'Enter the salary.' };
  if (paysCommission(pay.salaryType) && !isPositive(pay.commissionRate) && !isPositive(pay.recoveryRate)) {
    return { field: 'commissionRate', message: 'Enter a percentage on sales, on recovery, or both.' };
  }
  return null;
}

/**
 * The pay columns to write, with what the type does not use forced to zero.
 *
 * All are always stored, so a user switched from commission to a fixed salary would
 * otherwise keep their old percentages sitting in the row: invisible on a form that no
 * longer shows them, and waiting to be picked up by the next payroll.
 */
export function payColumns(pay: PayFigures): PayFigures {
  const salary = paysSalary(pay.salaryType) ? pay.salary : '0';
  const rates = paysCommission(pay.salaryType) ? pay : { commissionRate: '0', recoveryRate: '0' };
  return { salaryType: pay.salaryType, salary, commissionRate: rates.commissionRate, recoveryRate: rates.recoveryRate };
}
