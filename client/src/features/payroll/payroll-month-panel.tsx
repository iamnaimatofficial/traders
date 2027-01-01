import { useState } from 'react';
import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Banknote, CircleCheck, Clock, FilePlus2, HandCoins, Pencil, Users } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { Button, ButtonLink } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { MonthPicker } from '@/components/ui/month-picker';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { MoneyText } from '@/components/ui/money-text';
import { formatMoney, formatQuantity } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { paysCommission, paysSalary, ratesText } from '@/features/users/pay';
import { DeductionsDialog } from './deductions-dialog';
import { PayDialog } from './pay-dialog';
import { PayslipFormDialog } from './payslip-form-dialog';
import { SalaryDialog } from './salary-dialog';
import { currentMonth, fetchPayroll, monthLabel, payrollQueryKey } from './payroll.api';
import type { CommissionPart, EmployeePayrollRow, PayslipSummary } from './payroll.api';
import { PayslipStatusBadge } from './payslip-status-badge';

/**
 * The month's payroll: every employee, their base salary, what is taken off every
 * month, and where this month's payslip stands.
 *
 * Before a payslip exists the row shows a *projected* net — base salary and the
 * commission so far, less the standing deductions — clearly marked as a projection.
 * Making the payslip is where the one-off bonus and extra deductions come in; once it
 * exists its own net replaces the projection and the row shows paid or unpaid. The
 * commission columns always show the month as it stands now.
 */
export function PayrollMonthPanel() {
  const { can } = useSession();
  const canManage = can(PERMISSIONS.PAYROLL_MANAGE);

  const [month, setMonth] = useState(currentMonth);
  const [deductionsFor, setDeductionsFor] = useState<EmployeePayrollRow | null>(null);
  const [salaryFor, setSalaryFor] = useState<EmployeePayrollRow | null>(null);
  const [payslipFor, setPayslipFor] = useState<EmployeePayrollRow | null>(null);
  const [payFor, setPayFor] = useState<PayslipSummary | null>(null);

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const payroll = useQuery({
    queryKey: payrollQueryKey(month),
    queryFn: ({ signal }) => fetchPayroll(month, signal),
    placeholderData: keepPreviousData,
  });

  const summary = payroll.data?.summary;

  const columns: Column<EmployeePayrollRow>[] = [
    {
      key: 'employee',
      header: 'Employee',
      className: 'min-w-[11rem]',
      render: (row) => (
        <>
          <span className="block font-medium">
            {row.name}
            {!row.active && <span className="ml-2 text-xs font-normal text-muted-foreground">(inactive)</span>}
          </span>
          <span className="block text-xs text-muted-foreground">
            {row.roleName}
            {paysCommission(row.salaryType) && ` · ${ratesText(row)}`}
          </span>
        </>
      ),
    },
    {
      key: 'base',
      header: 'Salary',
      align: 'right',
      className: 'tabular whitespace-nowrap',
      render: (row) =>
        !paysSalary(row.salaryType) ? (
          <span className="text-muted-foreground">Commission only</span>
        ) : (
          <span className="inline-flex items-center justify-end gap-1">
            {formatMoney(row.baseSalary, currency)}
            {/* Changing it is for as long as no payslip has been made for the month. */}
            {canManage && !row.payslip && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 w-7 px-0"
                aria-label={`Change salary for ${row.name}`}
                onClick={() => setSalaryFor(row)}
              >
                <Pencil aria-hidden className="h-3.5 w-3.5" />
              </Button>
            )}
          </span>
        ),
    },
    {
      key: 'sales-commission',
      header: 'Sales commission',
      align: 'right',
      priority: 2,
      className: 'tabular',
      render: (row) => (
        <CommissionCell part={row.commission?.sales} currency={currency}>
          {Number(row.commission?.sales.returned ?? 0) > 0 && (
            <span className="block whitespace-nowrap text-xs text-muted-foreground">after {formatQuantity(row.commission?.sales.returned)} returned</span>
          )}
        </CommissionCell>
      ),
    },
    {
      key: 'recovery-commission',
      header: 'Recovery commission',
      align: 'right',
      priority: 2,
      className: 'tabular',
      render: (row) => <CommissionCell part={row.commission?.recovery} currency={currency} />,
    },
    {
      key: 'deductions',
      header: 'Standing deductions',
      align: 'right',
      priority: 2,
      className: 'tabular',
      render: (row) => {
        const active = row.deductions.filter((item) => item.active);
        return (
          <button
            type="button"
            aria-label={`Deductions for ${row.name}`}
            onClick={() => setDeductionsFor(row)}
            className="ml-auto block rounded-md px-1.5 py-1 text-right underline-offset-2 hover:bg-surface-sunken hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          >
            <span className="block whitespace-nowrap">
              {active.length === 0 ? <span className="text-muted-foreground">None — add</span> : `− ${formatMoney(row.standingDeductions, currency)}`}
            </span>
            {active.length > 0 && (
              <span className="block max-w-[14rem] truncate text-xs text-muted-foreground" title={active.map((item) => item.title).join(', ')}>
                {active.map((item) => item.title).join(', ')}
              </span>
            )}
          </button>
        );
      },
    },
    {
      key: 'net',
      header: 'Net salary',
      align: 'right',
      className: 'tabular whitespace-nowrap',
      render: (row) => (
        <>
          {row.payslip ? (
            <>
              <span className="block font-semibold">{formatMoney(row.payslip.netSalary, currency)}</span>
              {Number(row.payslip.additions) > 0 && (
                <span className="block text-xs text-muted-foreground">Includes {formatMoney(row.payslip.additions, currency)} added</span>
              )}
            </>
          ) : (
            <>
              <span className="block text-muted-foreground">{formatMoney(row.projectedNet, currency)}</span>
              <span className="block text-xs text-muted-foreground">Projected</span>
              {/* The commission columns are hidden on a phone, where this stands in for them. */}
              {Number(row.commission?.total ?? 0) > 0 && (
                <span className="block text-xs text-muted-foreground md:hidden">
                  with {formatMoney(row.commission?.total, currency)} commission
                </span>
              )}
            </>
          )}
          <span className="mt-1 inline-block">
            <PayslipStatusBadge status={row.payslip?.status ?? null} />
          </span>
        </>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => (
        <div className="flex flex-wrap justify-end gap-1">
          {canManage && !row.payslip && row.active && (
            <Button size="sm" variant="secondary" aria-label={`Create payslip for ${row.name}`} onClick={() => setPayslipFor(row)}>
              <FilePlus2 aria-hidden className="h-3.5 w-3.5" />
              Create payslip
            </Button>
          )}
          {row.payslip && (
            <ButtonLink variant="ghost" to={`/payroll/payslips/${row.payslip.id}`} aria-label={`View payslip for ${row.name}`}>
              View payslip
            </ButtonLink>
          )}
          {canManage && row.payslip?.status === 'UNPAID' && (
            <Button size="sm" aria-label={`Mark ${row.name}'s payslip paid`} onClick={() => setPayFor(row.payslip)}>
              <HandCoins aria-hidden className="h-3.5 w-3.5" />
              Mark paid
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <KpiBand
        label="Payroll totals"
        scope={[monthLabel(month)]}
        isPending={payroll.isPending}
        isRefreshing={payroll.isPlaceholderData}
        isError={payroll.isError}
        onRetry={() => void payroll.refetch()}
      >
        <KpiCard
          icon={Users}
          tint="indigo"
          label="Employees"
          value={summary?.employees}
          detail={summary ? `${summary.withPayslip} with a payslip, ${summary.awaitingPayslip} waiting` : undefined}
        />
        <KpiCard
          icon={Banknote}
          tint="indigo"
          label="Net payroll"
          value={summary ? <MoneyText value={summary.totalNet} currency={currency} /> : undefined}
          detail="across this month’s payslips"
        />
        <KpiCard
          icon={CircleCheck}
          tint="emerald"
          label="Paid"
          value={summary ? <MoneyText value={summary.paidNet} currency={currency} /> : undefined}
        />
        <KpiCard
          icon={Clock}
          tint="amber"
          label="Unpaid"
          value={summary ? <MoneyText value={summary.unpaidNet} currency={currency} /> : undefined}
          detail={summary && Number(summary.unpaidNet) > 0 ? 'still to be paid' : undefined}
        />
      </KpiBand>

      <Card>
        <CardHeader
          title={`Payroll — ${monthLabel(month)}`}
          description="Salary, commission so far and standing deductions for each employee. Bonuses and one-off deductions are added when the payslip is created."
          actions={
            <div className="flex items-center gap-2">
              <label htmlFor="payroll-month" className="text-sm font-medium">
                Month
              </label>
              <MonthPicker
                id="payroll-month"
                wrapperClassName="w-44"
                className="h-9 text-sm"
                value={month}
                max={currentMonth()}
                onChange={(next) => next && setMonth(next)}
              />
            </div>
          }
        />
        <DataTable
          density="compact"
          columns={columns}
          rows={payroll.data?.rows}
          rowKey={(row) => row.userId}
          isPending={payroll.isPending}
          isError={payroll.isError}
          error={payroll.error}
          onRetry={() => void payroll.refetch()}
          loadingLabel="Loading payroll…"
          skeletonRows={6}
          stickyHeader
          scrollLabel="Payroll, scrollable"
          unit="employees"
          empty={{ title: 'No employees yet', description: 'Add users under Settings → Users and they will appear here.' }}
        />
      </Card>

      {deductionsFor && (
        <DeductionsDialog open employee={deductionsFor} canManage={canManage} currency={currency} onClose={() => setDeductionsFor(null)} />
      )}
      {salaryFor && <SalaryDialog open employee={salaryFor} currency={currency} onClose={() => setSalaryFor(null)} />}
      {payslipFor && (
        <PayslipFormDialog open employee={payslipFor} month={month} currency={currency} onClose={() => setPayslipFor(null)} />
      )}
      {payFor && <PayDialog open payslip={payFor} currency={currency} onClose={() => setPayFor(null)} />}
    </>
  );
}

/** What one percentage has earned, over what it is taken of. A dash when they are not paid that way. */
function CommissionCell({ part, currency, children }: { part: CommissionPart | undefined; currency: string; children?: ReactNode }) {
  if (!part || Number(part.rate) === 0) return <span className="text-muted-foreground">—</span>;
  return (
    <>
      <span className="block whitespace-nowrap">{formatMoney(part.amount, currency)}</span>
      <span className="block whitespace-nowrap text-xs text-muted-foreground">
        {part.rate}% of {formatQuantity(part.base)}
      </span>
      {children}
    </>
  );
}
