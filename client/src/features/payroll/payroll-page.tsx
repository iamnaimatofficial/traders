import { useState } from 'react';
import { PageHeading } from '@/components/app-shell';
import { Tabs } from '@/components/ui/tabs';
import { PayrollMonthPanel } from './payroll-month-panel';
import { PayslipsPanel } from './payslips-panel';

type Tab = 'payroll' | 'payslips';

/**
 * Payroll: salaries, standing deductions and payslips for the whole staff.
 *
 * Two views of the same records. *Payroll* is the working view for one month — every
 * employee, what they are paid, and where their payslip stands. *Payslips* is the
 * record of every payslip ever made.
 */
export function PayrollPage() {
  const [tab, setTab] = useState<Tab>('payroll');

  return (
    <>
      <PageHeading
        title="Payroll"
        description="Salaries, deductions and payslips. Create a payslip with bonuses, commission and deductions, then record it paid."
      />
      <Tabs
        label="Payroll sections"
        tabs={[
          { id: 'payroll', label: 'Payroll' },
          { id: 'payslips', label: 'Payslips' },
        ]}
        value={tab}
        onChange={setTab}
      >
        {tab === 'payroll' && <PayrollMonthPanel />}
        {tab === 'payslips' && <PayslipsPanel />}
      </Tabs>
    </>
  );
}
