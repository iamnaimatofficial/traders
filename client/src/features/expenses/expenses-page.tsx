import { useMemo, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarRange, CircleDollarSign, FileText, Pencil, Plus, Receipt, Trash2, TrendingUp } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { FormAlert } from '@/components/ui/field';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { MoneyText } from '@/components/ui/money-text';
import { FilterDate, FilterSelect } from '@/components/ui/toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { describeRange } from '@/lib/date-ranges';
import { formatDate, formatMoney } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import {
  activeExpenseCategoriesQueryKey,
  currentMonthRange,
  deleteExpense,
  expenseSummaryQueryKey,
  expensesQueryKey,
  fetchActiveExpenseCategories,
  fetchExpenseSummary,
  fetchExpenses,
} from './expenses.api';
import type { Expense, ExpensesQuery } from './expenses.api';
import { ExpenseDialog } from './expense-dialog';

const PAGE_SIZE = 15;

/**
 * Expenses, and the profit left after them.
 *
 * The screen opens on the current calendar month, because "what did we spend
 * this month, and what did we actually make" is the question it exists to
 * answer. Widening the range is one control away.
 *
 * Every figure in the band comes from the server already calculated. Nothing
 * here subtracts one number from another — net profit has exactly one
 * derivation, and it is not in the browser.
 */
export function ExpensesPage() {
  const { can } = useSession();
  const canManage = can(PERMISSIONS.EXPENSES_MANAGE);
  const seesCosts = can(PERMISSIONS.COSTS_VIEW);

  // Computed once per mount rather than on every render, so the default range
  // is stable while the screen is open.
  const thisMonth = useMemo(() => currentMonthRange(), []);

  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    categoryId: 'all',
    dateFrom: thisMonth.dateFrom,
    dateTo: thisMonth.dateTo,
  });

  const [editing, setEditing] = useState<Expense | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [deleting, setDeleting] = useState<Expense | null>(null);

  const range = { dateFrom: filters.dateFrom, dateTo: filters.dateTo };

  const query: ExpensesQuery = {
    search: debouncedSearch,
    categoryId: filters.categoryId,
    ...range,
    page,
    pageSize: PAGE_SIZE,
  };

  const summary = useQuery({
    queryKey: expenseSummaryQueryKey(range),
    queryFn: ({ signal }) => fetchExpenseSummary(range, signal),
  });

  const expenses = useQuery({
    queryKey: expensesQueryKey(query),
    queryFn: ({ signal }) => fetchExpenses(query, signal),
    placeholderData: keepPreviousData,
  });

  const categories = useQuery({
    queryKey: activeExpenseCategoriesQueryKey,
    queryFn: ({ signal }) => fetchActiveExpenseCategories(signal),
    staleTime: 5 * 60_000,
  });

  const currency = summary.data?.currency ?? 'PKR';
  const netProfit = Number(summary.data?.netProfit ?? '0');

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<Expense>[] = [
    {
      key: 'date',
      header: 'Date',
      className: 'whitespace-nowrap',
      render: (row) => (
        <>
          <span className="block">{formatDate(row.date)}</span>
          <span className="block text-xs text-muted-foreground">{row.createdByName}</span>
        </>
      ),
    },
    {
      key: 'category',
      header: 'Category',
      render: (row) => (
        <>
          <span className="block font-medium">{row.categoryName}</span>
          {row.notes && <span className="block text-xs text-muted-foreground">{row.notes}</span>}
        </>
      ),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      className: 'tabular',
      render: (row) => <span className="font-semibold">{formatMoney(row.amount, currency)}</span>,
    },
    {
      key: 'paymentMethod',
      priority: 2,
      header: 'Paid by',
      render: (row) => row.paymentMethod,
    },
    {
      key: 'reference',
      priority: 2,
      header: 'Reference',
      render: (row) => row.reference ?? <span className="text-muted-foreground">—</span>,
    },
    ...(canManage
      ? [
          {
            key: 'actions',
            header: 'Actions',
            srOnlyHeader: true,
            align: 'right' as const,
            render: (row: Expense) => (
              <div className="flex justify-end gap-1">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    setEditing(row);
                    setDialogOpen(true);
                  }}
                >
                  <Pencil aria-hidden className="h-3.5 w-3.5" />
                  Edit
                </Button>
                <Button size="sm" variant="ghost" aria-label={`Delete expense of ${row.amount}`} onClick={() => setDeleting(row)}>
                  <Trash2 aria-hidden className="h-3.5 w-3.5" />
                </Button>
              </div>
            ),
          },
        ]
      : []),
  ];

  return (
    <>
      <PageHeading
        title="Expenses"
        description="Running costs of the shop, and the profit that is left once they are taken off."
        actions={
          canManage && (
            <Button size="sm" onClick={openCreate}>
              <Plus aria-hidden className="h-4 w-4" />
              Record expense
            </Button>
          )
        }
      />

      {/* The answer to "what did we make", in the order it is reasoned about:
          sales, then what the goods cost, then what the shop cost. */}
      {/* The cards follow the dates but not the category: profit is a question
          about the whole shop over a period, not about one kind of spending. */}
      <KpiBand
        label={seesCosts ? 'Profit and expenses' : 'Sales and expenses'}
        scope={[describeRange(filters.dateFrom, filters.dateTo)]}
        isPending={summary.isPending}
        isError={summary.isError}
        onRetry={() => void summary.refetch()}
      >
        <KpiCard
          icon={FileText}
          tint="indigo"
          label="Sales"
          value={summary.data && <MoneyText value={summary.data.revenue} currency={currency} />}
          detail={
            summary.data && Number(summary.data.returns) > 0
              ? `After ${formatMoney(summary.data.returns, currency)} returned`
              : 'Posted invoices'
          }
        />
        {seesCosts && (
          <KpiCard
            icon={TrendingUp}
            tint="emerald"
            label="Gross profit"
            value={summary.data && <MoneyText value={summary.data.grossProfit ?? '0'} currency={currency} />}
            detail={summary.data && `Goods cost ${formatMoney(summary.data.costOfGoodsSold ?? '0', currency)}`}
          />
        )}
        <KpiCard
          icon={Receipt}
          tint="amber"
          label="Expenses"
          value={summary.data && <MoneyText value={summary.data.expenses} currency={currency} />}
          detail={summary.data && `${summary.data.expenseCount} recorded`}
        />
        {seesCosts && (
          <KpiCard
            icon={CircleDollarSign}
            tint="emerald"
            label="Net profit"
            value={summary.data && <MoneyText value={summary.data.netProfit ?? '0'} currency={currency} />}
            detail={
              Number(summary.data?.returnsLost ?? 0) > 0
                ? `After expenses and ${formatMoney(summary.data?.returnsLost, currency)} of returned goods lost`
                : 'Gross profit less expenses'
            }
            tone={netProfit < 0 ? 'danger' : 'success'}
          />
        )}
      </KpiBand>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] lg:items-start">
        <Card>
          <CardHeader
            title="Recorded expenses"
            description="Newest first. Showing the current month unless the dates are changed."
          />

          <ListToolbar
            search={search}
            onSearchChange={setSearch}
            searchLabel="Search expenses"
            placeholder="Search by category, reference or note…"
          >
            <FilterSelect
              label="Filter by category"
              value={filters.categoryId}
              onChange={(event) => setFilter('categoryId', event.target.value)}
            >
              <option value="all">All categories</option>
              {(categories.data ?? []).map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </FilterSelect>

            <FilterDate
              label="From date"
              value={filters.dateFrom}
              onChange={(value) => setFilter('dateFrom', value)}
            />
            <FilterDate
              label="To date"
              value={filters.dateTo}
              onChange={(value) => setFilter('dateTo', value)}
            />
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setFilter('dateFrom', thisMonth.dateFrom);
                setFilter('dateTo', thisMonth.dateTo);
              }}
            >
              <CalendarRange aria-hidden className="h-4 w-4" />
              This month
            </Button>
          </ListToolbar>

          <DataTable
            columns={columns}
            rows={expenses.data?.data}
            rowKey={(row) => row.id}
            isPending={expenses.isPending}
            isError={expenses.isError}
            error={expenses.error}
            onRetry={() => void expenses.refetch()}
            loadingLabel="Loading expenses…"
            skeletonRows={8}
            stickyHeader
            scrollLabel="Expenses, scrollable"
            unit="expenses"
            meta={expenses.data?.meta}
            onPageChange={setPage}
            empty={{
              title: isFiltered ? 'No matching expenses' : 'Nothing recorded this month',
              description: isFiltered
                ? 'Try a different search term, category or date range.'
                : canManage
                  ? 'Record rent, salaries, electricity and the rest so the net profit figure means something.'
                  : 'No expense has been recorded for this month yet.',
            }}
          />
        </Card>

        <Card>
          <CardHeader title="Where it went" description="Largest heading first, for the period shown." />
          <CardBody>
            {summary.isPending && <p className="text-sm text-muted-foreground">Loading…</p>}
            {summary.isError && <FormAlert>{summary.error.message}</FormAlert>}
            {summary.data && summary.data.byCategory.length === 0 && (
              <p className="text-sm text-muted-foreground">No expenses in this period.</p>
            )}
            {summary.data && summary.data.byCategory.length > 0 && (
              // Named, because the same heading and amount also appear in the
              // table beside it — without this there is no way to say which of
              // the two a reader (or a test) is looking at.
              <dl aria-label="Expenses by category" className="grid grid-cols-1 gap-2 text-sm">
                {summary.data.byCategory.map((entry) => (
                  <div key={entry.categoryId} className="flex justify-between gap-4">
                    <dt className="min-w-0">
                      <span className="block truncate">{entry.categoryName}</span>
                      <span className="block text-xs text-muted-foreground">
                        {entry.count} {entry.count === 1 ? 'entry' : 'entries'}
                      </span>
                    </dt>
                    <dd className="tabular shrink-0 font-medium">{formatMoney(entry.amount, currency)}</dd>
                  </div>
                ))}
                <div className="flex justify-between gap-4 border-t border-border pt-2 font-semibold">
                  <dt>Total</dt>
                  <dd className="tabular">{formatMoney(summary.data.expenses, currency)}</dd>
                </div>
              </dl>
            )}
          </CardBody>
        </Card>
      </div>

      {/* Mounted only while open, so each session starts from clean state. */}
      {dialogOpen && (
        <ExpenseDialog open={dialogOpen} onClose={() => setDialogOpen(false)} expense={editing} />
      )}
      {deleting && <DeleteExpenseDialog expense={deleting} onClose={() => setDeleting(null)} currency={currency} />}
    </>
  );
}

/**
 * Deletion, not deactivation — the opposite of everywhere else here, and
 * correct for this one record. Nothing refers to an expense, so a mistyped one
 * is noise in the monthly total rather than a fact worth keeping.
 */
function DeleteExpenseDialog({
  expense,
  onClose,
  currency,
}: {
  expense: Expense;
  onClose: () => void;
  currency: string;
}) {
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);

  const mutation = useMutation({
    mutationFn: () => deleteExpense(expense.id),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['expenses'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
      onClose();
    },
    onError: (mutationError: Error) => setError(mutationError.message),
  });

  return (
    <Dialog
      open
      onClose={onClose}
      title="Delete this expense?"
      description={`${expense.categoryName} · ${formatMoney(expense.amount, currency)} · ${formatDate(expense.date)}`}
      size="sm"
      footer={
        <div className="flex justify-end gap-3">
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Keep it
          </Button>
          <Button variant="destructive" loading={mutation.isPending} onClick={() => mutation.mutate()}>
            {mutation.isPending ? 'Deleting…' : 'Delete expense'}
          </Button>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 p-5 text-sm">
        <p>
          It will be removed from the expense total and from the net profit figure for this period. Nothing else in the
          system refers to it.
        </p>
        {error && <FormAlert>{error}</FormAlert>}
      </div>
    </Dialog>
  );
}
