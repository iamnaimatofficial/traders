import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Ban, Clock, FileText, HandCoins, Plus, Receipt } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { QuickRangeBar } from '@/components/ui/quick-range-bar';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { Button } from '@/components/ui/button';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { MoneyText } from '@/components/ui/money-text';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { paymentTag } from './payment-tag';
import { useListFilters } from '@/lib/use-list-filters';
import { LIST_CHIPS, describeRange } from '@/lib/date-ranges';
import { formatDate, formatMoney, formatShare } from '@/lib/format';
import { RouteFilter } from '@/features/recovery/route-filter';
import { useRouteLabel } from '@/features/recovery/use-route-label';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from './customer-options';
import { fetchInvoiceStats, fetchInvoices, invoiceStatsQueryKey, invoicesQueryKey } from './invoices.api';
import type { InvoiceScope, InvoiceSummary, InvoicesQuery } from './invoices.api';

const PAGE_SIZE = 15;

export function InvoicesPage() {
  const navigate = useNavigate();
  const { can } = useSession();
  const canSell = can(PERMISSIONS.INVOICES_CREATE);
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    customerId: 'all',
    areaId: 'all',
    invoiceStatus: 'all' as InvoicesQuery['invoiceStatus'],
    dateFrom: '',
    dateTo: '',
  });

  // What the totals band is asked: every filter the list has except its status,
  // which the band breaks down rather than narrows by. One object feeds both the
  // request and the caption, so what the cards say they cover and what they were
  // asked can never be two different things.
  const scope: InvoiceScope = {
    search: debouncedSearch,
    customerId: filters.customerId,
    areaId: filters.areaId,
    ...(filters.dateFrom ? { dateFrom: filters.dateFrom } : {}),
    ...(filters.dateTo ? { dateTo: filters.dateTo } : {}),
  };

  const query: InvoicesQuery = {
    ...scope,
    invoiceStatus: filters.invoiceStatus,
    ...(filters.dateFrom ? { dateFrom: filters.dateFrom } : {}),
    ...(filters.dateTo ? { dateTo: filters.dateTo } : {}),
    page,
    pageSize: PAGE_SIZE,
  };

  const invoices = useQuery({
    queryKey: invoicesQueryKey(query),
    queryFn: ({ signal }) => fetchInvoices(query, signal),
    placeholderData: keepPreviousData,
  });

  const stats = useQuery({
    queryKey: invoiceStatsQueryKey(scope),
    queryFn: ({ signal }) => fetchInvoiceStats(scope, signal),
    // Keep the last answer on screen while a new filter's is on its way, so the
    // band dims rather than collapsing to bars on every keystroke in the search box.
    placeholderData: keepPreviousData,
  });

  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerOptions(signal),
    staleTime: 5 * 60_000,
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const routeLabel = useRouteLabel(filters.areaId);
  const customerLabel =
    filters.customerId === 'all' ? null : (customers.data?.find((c) => c.id === filters.customerId)?.name ?? null);
  const scopeLabels = [
    describeRange(filters.dateFrom, filters.dateTo),
    routeLabel,
    customerLabel,
    debouncedSearch ? `“${debouncedSearch}”` : null,
  ].filter((part): part is string => part !== null);
  const totals = stats.data;

  const columns: Column<InvoiceSummary>[] = [
    {
      key: 'invoiceNumber',
      header: 'Invoice',
      render: (row) => (
        <>
          {/* Unbreakable: "NT-" over "000009" reads as two different things. */}
          <Link
            to={`/sales-invoices/${row.id}`}
            className="whitespace-nowrap font-semibold text-ink tabular underline-offset-2 hover:underline"
          >
            {row.invoiceNumber}
          </Link>
          <span className="block whitespace-nowrap text-xs text-ink-muted">{formatDate(row.date)}</span>
        </>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (row) => (
        <span className="flex items-center gap-3">
          <InitialsAvatar name={row.customerName} />
          <span className="min-w-0">
            <span className="block font-semibold text-ink">{row.customerName}</span>
            <span className="block text-xs text-ink-muted">
              {row.itemCount} item{row.itemCount === 1 ? '' : 's'}
            </span>
          </span>
        </span>
      ),
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      className: 'tabular whitespace-nowrap font-semibold text-ink',
      render: (row) => formatMoney(row.total, currency),
    },
    {
      key: 'paidAmount',
      priority: 3,
      header: 'Paid',
      align: 'right',
      className: 'tabular whitespace-nowrap text-ink-muted',
      render: (row) => formatMoney(row.paidAmount, currency),
    },
    {
      key: 'creditAmount',
      priority: 2,
      header: 'On credit',
      align: 'right',
      className: 'tabular whitespace-nowrap',
      render: (row) =>
        Number(row.creditAmount) > 0 ? (
          <span className="font-semibold text-warning">{formatMoney(row.creditAmount, currency)}</span>
        ) : (
          <span className="text-ink-subtle">None</span>
        ),
    },
    {
      key: 'status', align: 'center',
      header: 'Status',
      // How it was paid, read from the invoice: Paid, Part paid, On credit,
      // Cancelled or Draft. The word carries it; the colour repeats it.
      render: (row) => {
        const tag = paymentTag(row);
        return <Badge tone={tag.tone}>{tag.label}</Badge>;
      },
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => (
        <Button size="sm" variant="ghost" onClick={() => navigate(`/sales-invoices/${row.id}`)}>
          View
        </Button>
      ),
    },
  ];

  return (
    <>
      <PageHeading
        title="Sales invoices"
        description="Every sale, with the stock and ledger effects it produced."
        actions={
          canSell ? (
            <Button size="sm" onClick={() => navigate('/sales-invoices/new')}>
              <Plus aria-hidden className="h-4 w-4" />
              New sale
            </Button>
          ) : undefined
        }
      />

      <KpiBand
        label="Sales totals"
        scope={scopeLabels}
        isPending={stats.isPending}
        isRefreshing={stats.isPlaceholderData}
        isError={stats.isError}
        onRetry={() => void stats.refetch()}
      >
        <KpiCard
          icon={FileText}
          label="Total sales"
          value={totals ? <MoneyText value={totals.sales} currency={currency} /> : undefined}
          detail={totals ? `${totals.invoices} posted invoice${totals.invoices === 1 ? '' : 's'}` : undefined}
        />
        <KpiCard
          icon={HandCoins}
          tint="emerald"
          label="Paid at sale"
          value={totals ? <MoneyText value={totals.paidAtSale} currency={currency} /> : undefined}
          tone={totals ? 'success' : 'default'}
          meter={
            totals
              ? {
                  // A bar for the share the caption states; the caption is the figure.
                  percent: Number(totals.sales) > 0 ? String((Number(totals.paidAtSale) / Number(totals.sales)) * 100) : null,
                  tint: 'emerald',
                  caption: `${formatShare(totals.paidAtSale, totals.sales) ?? '—'} of sales`,
                }
              : undefined
          }
        />
        <KpiCard
          icon={Clock}
          tint="amber"
          label="On credit"
          value={totals ? <MoneyText value={totals.onCredit} currency={currency} /> : undefined}
          detail={totals ? `${formatShare(totals.onCredit, totals.sales) ?? '—'} of sales` : undefined}
        />
        <KpiCard
          icon={Receipt}
          label="Invoices"
          value={totals?.invoices}
          detail={totals ? (totals.average ? `Average ${formatMoney(totals.average, currency)}` : 'Nothing sold yet') : undefined}
        />
        <KpiCard
          icon={Ban}
          tint="rose"
          label="Cancelled"
          value={totals?.cancelled.count}
          detail={
            totals
              ? `${totals.drafts.count} draft${totals.drafts.count === 1 ? '' : 's'} not yet posted`
              : undefined
          }
        />
      </KpiBand>

      <Card>
        <CardHeader
          title="All invoices"
          description="A cancelled invoice keeps its history; its effects are reversed rather than erased."
        />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search invoices"
          placeholder="Search by invoice number or customer…"
        >
          <FilterSelect
            label="Filter by customer"
            value={filters.customerId}
            onChange={(event) => setFilter('customerId', event.target.value)}
          >
            <option value="all">All customers</option>
            {(customers.data ?? []).map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </FilterSelect>

          <RouteFilter value={filters.areaId} onChange={(next) => setFilter('areaId', next)} />

          <FilterSelect
            label="Filter by status"
            value={filters.invoiceStatus}
            onChange={(event) => setFilter('invoiceStatus', event.target.value as InvoicesQuery['invoiceStatus'])}
          >
            <option value="all">All statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="POSTED">Posted</option>
            <option value="CANCELLED">Cancelled</option>
          </FilterSelect>

          <QuickRangeBar
            chips={LIST_CHIPS}
            fromLabel="Invoices from date"
            toLabel="Invoices to date"
            from={filters.dateFrom}
            to={filters.dateTo}
            onChange={(next) => {
              setFilter('dateFrom', next.from);
              setFilter('dateTo', next.to);
            }}
          />
        </ListToolbar>

        <DataTable
          columns={columns}
          rows={invoices.data?.data}
          rowKey={(row) => row.id}
          isPending={invoices.isPending}
          isError={invoices.isError}
          error={invoices.error}
          onRetry={() => void invoices.refetch()}
          loadingLabel="Loading invoices…"
          skeletonRows={8}
          stickyHeader
          scrollLabel="Invoices, scrollable"
          unit="invoices"
          meta={invoices.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching invoices' : 'No invoices yet',
            description: isFiltered
              ? 'Try a different search term, customer, route or date range.'
              : 'Record your first sale to start building sales history.',
            action: isFiltered || !canSell ? undefined : (
              <Button size="sm" onClick={() => navigate('/sales-invoices/new')}>
                <Plus aria-hidden className="h-4 w-4" />
                New sale
              </Button>
            ),
          }}
        />
      </Card>
    </>
  );
}
