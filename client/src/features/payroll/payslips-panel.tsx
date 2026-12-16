import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Card, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { MonthPicker } from '@/components/ui/month-picker';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { FilterSelect } from '@/components/ui/toolbar';
import { formatDate, formatMoney } from '@/lib/format';
import { useListFilters } from '@/lib/use-list-filters';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { fetchPayslips, monthLabel, payslipsQueryKey } from './payroll.api';
import type { PayslipSummary, PayslipsQuery } from './payroll.api';
import { PayslipStatusBadge } from './payslip-status-badge';

const PAGE_SIZE = 15;

/**
 * Every payslip ever made, newest month first — the record.
 *
 * A payslip is a snapshot, so this reads the same years from now whatever has since
 * happened to the employee. Cancelled payslips are kept and shown (they are part of
 * the record), but they never count towards a month's totals.
 */
export function PayslipsPanel() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    month: '',
    status: 'all' as PayslipsQuery['status'],
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const query: PayslipsQuery = { month: filters.month, status: filters.status, search: debouncedSearch, page, pageSize: PAGE_SIZE };
  const payslips = useQuery({
    queryKey: payslipsQueryKey(query),
    queryFn: ({ signal }) => fetchPayslips(query, signal),
    placeholderData: keepPreviousData,
  });

  const columns: Column<PayslipSummary>[] = [
    {
      key: 'number',
      header: 'Payslip',
      className: 'whitespace-nowrap',
      render: (row) => (
        <Link to={`/payroll/payslips/${row.id}`} className="font-medium underline-offset-2 hover:underline">
          {row.number}
        </Link>
      ),
    },
    {
      key: 'employee',
      header: 'Employee',
      render: (row) => (
        <>
          <span className="block font-medium">{row.employeeName}</span>
          {row.employeeRole && <span className="block text-xs text-muted-foreground">{row.employeeRole}</span>}
        </>
      ),
    },
    { key: 'month', header: 'Month', priority: 2, className: 'whitespace-nowrap', render: (row) => monthLabel(row.periodMonth) },
    {
      key: 'net',
      header: 'Net salary',
      align: 'right',
      className: 'tabular whitespace-nowrap font-semibold',
      render: (row) => formatMoney(row.netSalary, currency),
    },
    { key: 'status', header: 'Status', align: 'center', render: (row) => <PayslipStatusBadge status={row.status} /> },
    {
      key: 'paid',
      header: 'Paid on',
      priority: 3,
      className: 'whitespace-nowrap text-muted-foreground',
      render: (row) => (row.paidAt ? `${formatDate(row.paidAt)}${row.paidMethod ? ` · ${row.paidMethod}` : ''}` : '—'),
    },
  ];

  return (
    <Card>
      <CardHeader title="Payslips" description="Every payslip made, with its status. Open one to print it or record the payment." />
      <ListToolbar search={search} onSearchChange={setSearch} searchLabel="Search payslips" placeholder="Search by employee or payslip number…">
        <div className="flex items-center gap-2">
          <label htmlFor="payslip-month" className="text-sm font-medium">
            Month
          </label>
          <MonthPicker
            id="payslip-month"
            wrapperClassName="w-44"
            className="h-9 text-sm"
            value={filters.month}
            onChange={(next) => setFilter('month', next)}
          />
        </div>
        <FilterSelect label="Filter by status" value={filters.status} onChange={(event) => setFilter('status', event.target.value as PayslipsQuery['status'])}>
          <option value="all">All statuses</option>
          <option value="UNPAID">Unpaid</option>
          <option value="PAID">Paid</option>
          <option value="CANCELLED">Cancelled</option>
        </FilterSelect>
      </ListToolbar>
      <DataTable
        columns={columns}
        rows={payslips.data?.data}
        rowKey={(row) => row.id}
        meta={payslips.data?.meta}
        isPending={payslips.isPending}
        isError={payslips.isError}
        error={payslips.error}
        onRetry={() => void payslips.refetch()}
        onPageChange={setPage}
        loadingLabel="Loading payslips…"
        skeletonRows={6}
        scrollLabel="Payslips, scrollable"
        unit="payslips"
        empty={{
          title: isFiltered ? 'No matching payslips' : 'No payslips yet',
          description: isFiltered ? 'Try a different month, status or search.' : 'Create the first one from the Payroll tab.',
        }}
      />
    </Card>
  );
}
