import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Banknote, PackageCheck, PackageX, Plus, Undo2 } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { MoneyText } from '@/components/ui/money-text';
import { FilterSelect } from '@/components/ui/toolbar';
import { cn } from '@/lib/cn';
import { rangePresets, toIsoDate } from '@/lib/date-ranges';
import { countOf, formatDate, formatMoney, formatQuantity, formatShare } from '@/lib/format';
import { useListFilters } from '@/lib/use-list-filters';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { RETURN_REASONS, fetchReturnStats, fetchReturns, reasonLabel, returnStatsKey, returnsListKey } from './returns.api';
import type { ReturnReason, SalesReturn } from './returns.api';
import { ReturnNoteDialog } from './return-note-dialog';

const PAGE_SIZE = 20;

function thisMonth(): { dateFrom: string; dateTo: string } {
  const month = rangePresets(new Date()).find((preset) => preset.label === 'This month');
  return { dateFrom: toIsoDate(month?.from), dateTo: toIsoDate(month?.to) };
}

/** Everything customers brought back: this month's figures, then every return. */
export function ReturnsPage() {
  const navigate = useNavigate();
  const { can } = useSession();
  const canReturn = can(PERMISSIONS.RETURNS_CREATE);
  const [openId, setOpenId] = useState<string | null>(null);
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({ reason: 'all' });

  const business = useQuery({ queryKey: businessQueryKey, queryFn: ({ signal }) => fetchBusiness(signal), staleTime: 5 * 60_000 });
  const currency = business.data?.currency ?? 'PKR';

  const query = { search: debouncedSearch, reason: filters.reason as ReturnReason | 'all', page, pageSize: PAGE_SIZE };
  const returns = useQuery({
    queryKey: returnsListKey(query),
    queryFn: ({ signal }) => fetchReturns(query, signal),
    placeholderData: keepPreviousData,
  });
  const month = thisMonth();
  const stats = useQuery({ queryKey: returnStatsKey(month), queryFn: ({ signal }) => fetchReturnStats(month, signal) });
  const figures = stats.data;

  useEffect(() => {
    if (!canReturn || openId) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.key.toLowerCase() !== 'r') return;
      event.preventDefault();
      navigate('/sales-returns/new');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [canReturn, openId, navigate]);

  const columns = useMemo(() => returnColumns(currency, setOpenId), [currency]);
  const newReturn = (
    <Button size="sm" title="New return (Alt+R)" onClick={() => navigate('/sales-returns/new')}>
      <Plus aria-hidden className="h-4 w-4" />
      New return
    </Button>
  );
  const share = figures && Number(figures.sales) > 0 ? formatShare(figures.total, figures.sales) : null;

  return (
    <>
      <PageHeading
        title="Sales returns"
        description="Everything customers brought back, and what it cost you."
        actions={canReturn ? newReturn : undefined}
      />

      <div className="mb-6">
        <KpiBand label="Returns this month" scope={['This month']} isPending={stats.isPending} isError={stats.isError} onRetry={() => void stats.refetch()}>
          <KpiCard
            icon={Undo2}
            tint="indigo"
            label="Returned"
            value={figures && <MoneyText value={figures.total} currency={currency} />}
            detail={figures && `${countOf(figures.count, 'return')}${share ? `, ${share} of sales` : ''}`}
          />
          <KpiCard
            icon={PackageCheck}
            tint="emerald"
            label="Went back to stock"
            value={figures && <MoneyText value={figures.restocked} currency={currency} />}
            detail="At selling price"
          />
          {figures?.lostAtCost !== undefined && (
            <KpiCard
              icon={PackageX}
              tint="amber"
              label="Lost to damage and expiry"
              value={<MoneyText value={figures.lostAtCost} currency={currency} />}
              detail="At cost"
            />
          )}
          <KpiCard
            icon={Banknote}
            tint="amber"
            label="Cash given back"
            value={figures && <MoneyText value={figures.cashPaid} currency={currency} />}
            detail={figures && `${formatMoney(figures.offBalance, currency)} came off balances`}
          />
        </KpiBand>
      </div>

      {figures && figures.count > 0 && (
        <div className="mb-6 grid grid-cols-1 gap-6 md:grid-cols-2">
          <Card>
            <CardHeader title="Why goods come back" />
            <Bars label="Reasons, biggest first" rows={figures.byReason.map((row) => ({ key: row.reason, name: reasonLabel(row.reason), amount: row.amount }))} currency={currency} />
          </Card>
          <Card>
            <CardHeader title="Most returned products" />
            <Bars label="Products, biggest first" rows={figures.byProduct.map((row) => ({ key: row.productId, name: row.name, amount: row.amount }))} currency={currency} />
          </Card>
        </div>
      )}

      <Card>
        <ListToolbar search={search} onSearchChange={setSearch} searchLabel="Search returns" placeholder="Search return, bill, customer or product…">
          <FilterSelect label="Filter by reason" value={filters.reason} onChange={(event) => setFilter('reason', event.target.value)}>
            <option value="all">All reasons</option>
            {RETURN_REASONS.map((reason) => (
              <option key={reason.value} value={reason.value}>
                {reason.label}
              </option>
            ))}
          </FilterSelect>
        </ListToolbar>
        <DataTable
          columns={columns}
          rows={returns.data?.data}
          rowKey={(row) => row.id}
          isPending={returns.isPending}
          isError={returns.isError}
          error={returns.error}
          onRetry={() => void returns.refetch()}
          loadingLabel="Loading returns…"
          skeletonRows={6}
          stickyHeader
          scrollLabel="Returns, scrollable"
          unit="returns"
          meta={returns.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No returns match' : 'No returns yet',
            description: isFiltered ? 'Try another word, or choose all reasons.' : 'When a customer brings something back, record it here.',
            action: isFiltered || !canReturn ? undefined : newReturn,
          }}
        />
      </Card>

      {openId && <ReturnNoteDialog id={openId} onClose={() => setOpenId(null)} />}
    </>
  );
}

function Bars({ label, rows, currency }: { label: string; rows: { key: string; name: string; amount: string }[]; currency: string }) {
  const most = Number(rows[0]?.amount ?? 0) || 1;
  return (
    <ol aria-label={label} className="grid grid-cols-1 gap-3.5 p-5">
      {rows.map((row) => (
        <li key={row.key}>
          <span className="mb-1.5 flex justify-between gap-4 text-body-sm">
            <span className="truncate font-medium text-ink">{row.name}</span>
            <span className="shrink-0 tabular text-ink-muted">{formatMoney(row.amount, currency)}</span>
          </span>
          <span aria-hidden className="block h-2 overflow-hidden rounded-full bg-line-subtle">
            <span className="block h-full rounded-full bg-chart-bar-strong" style={{ width: `${Math.max(3, (Number(row.amount) / most) * 100)}%` }} />
          </span>
        </li>
      ))}
    </ol>
  );
}

function GivenBack({ row }: { row: SalesReturn }) {
  if (row.status === 'CANCELLED') return <Badge tone="neutral">Cancelled</Badge>;
  if (Number(row.offBalance) === 0) return <Badge tone="success">Cash</Badge>;
  return Number(row.cashPaid) > 0 ? <Badge tone="info">Cash and balance</Badge> : <Badge tone="warning">Off balance</Badge>;
}

const billsOf = (row: SalesReturn): string => [...new Set(row.items.flatMap((item) => item.invoiceNumber ?? []))].join(', ') || 'No bill';

function returnColumns(currency: string, onOpen: (id: string) => void): Column<SalesReturn>[] {
  return [
    {
      key: 'return',
      header: 'Return',
      render: (row) => (
        <>
          <span className="whitespace-nowrap font-semibold tabular">{row.returnNumber}</span>
          <span className="block whitespace-nowrap text-caption text-ink-muted">{formatDate(row.date)}</span>
        </>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (row) => (
        <>
          <span className="block font-semibold">{row.customerName}</span>
          <span className="block text-caption text-ink-muted tabular">{billsOf(row)}</span>
        </>
      ),
    },
    {
      key: 'items',
      header: 'Items and reason',
      priority: 2,
      render: (row) =>
        row.items.map((item) => (
          <span key={item.id} className="block text-body-sm">
            {formatQuantity(item.quantity)} {item.unitName} {item.productName}.{' '}
            <span className={item.restocked ? 'text-ink-muted' : 'text-danger'}>{reasonLabel(item.reason)}</span>
          </span>
        )),
    },
    {
      key: 'amount',
      header: 'Amount',
      align: 'right',
      render: (row) => (
        <span className={cn('whitespace-nowrap font-semibold tabular', row.status === 'CANCELLED' && 'text-ink-muted line-through')}>
          {formatMoney(row.total, currency)}
        </span>
      ),
    },
    { key: 'given', header: 'Given back', priority: 2, render: (row) => <GivenBack row={row} /> },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => (
        <Button size="sm" variant="ghost" aria-label={`View ${row.returnNumber}`} onClick={() => onOpen(row.id)}>
          View
        </Button>
      ),
    },
  ];
}
