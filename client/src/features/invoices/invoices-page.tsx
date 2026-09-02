import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input, Select } from '@/components/ui/field';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { formatDate, formatMoney } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { activeCustomerOptionsQueryKey, fetchActiveCustomerOptions } from './customer-options';
import { fetchInvoices, invoicesQueryKey } from './invoices.api';
import type { InvoiceSummary, InvoicesQuery } from './invoices.api';

const PAGE_SIZE = 15;

export function InvoicesPage() {
  const navigate = useNavigate();
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    customerId: 'all',
    invoiceStatus: 'all' as InvoicesQuery['invoiceStatus'],
    dateFrom: '',
    dateTo: '',
  });

  const query: InvoicesQuery = {
    search: debouncedSearch,
    customerId: filters.customerId,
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

  const columns: Column<InvoiceSummary>[] = [
    {
      key: 'invoiceNumber',
      header: 'Invoice',
      render: (row) => (
        <>
          <Link to={`/sales-invoices/${row.id}`} className="font-mono font-medium underline-offset-2 hover:underline">
            {row.invoiceNumber}
          </Link>
          <span className="block text-xs text-muted-foreground">{formatDate(row.date)}</span>
        </>
      ),
    },
    {
      key: 'customer',
      header: 'Customer',
      render: (row) => (
        <>
          <span className="block font-medium">{row.customerName}</span>
          <span className="block text-xs text-muted-foreground">
            {row.itemCount} item{row.itemCount === 1 ? '' : 's'}
          </span>
        </>
      ),
    },
    {
      key: 'total',
      header: 'Total',
      align: 'right',
      className: 'tabular',
      render: (row) => formatMoney(row.total, currency),
    },
    {
      key: 'paidAmount',
      header: 'Paid',
      align: 'right',
      className: 'tabular text-muted-foreground',
      render: (row) => formatMoney(row.paidAmount, currency),
    },
    {
      key: 'creditAmount',
      header: 'On credit',
      align: 'right',
      className: 'tabular',
      render: (row) =>
        Number(row.creditAmount) > 0 ? (
          <span className="font-medium text-warning">{formatMoney(row.creditAmount, currency)}</span>
        ) : (
          <span className="text-muted-foreground">—</span>
        ),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => (
        <Badge tone={row.status === 'POSTED' ? 'success' : 'danger'}>
          {row.status === 'POSTED' ? 'Posted' : 'Cancelled'}
        </Badge>
      ),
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
          <Button size="sm" onClick={() => navigate('/sales-invoices/new')}>
            <Plus aria-hidden className="h-4 w-4" />
            New sale
          </Button>
        }
      />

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
          <Select
            value={filters.customerId}
            onChange={(event) => setFilter('customerId', event.target.value)}
            className="h-9 w-auto text-sm"
            aria-label="Filter by customer"
          >
            <option value="all">All customers</option>
            {(customers.data ?? []).map((customer) => (
              <option key={customer.id} value={customer.id}>
                {customer.name}
              </option>
            ))}
          </Select>

          <Select
            value={filters.invoiceStatus}
            onChange={(event) => setFilter('invoiceStatus', event.target.value as InvoicesQuery['invoiceStatus'])}
            className="h-9 w-auto text-sm"
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="POSTED">Posted</option>
            <option value="CANCELLED">Cancelled</option>
          </Select>

          <Input
            type="date"
            value={filters.dateFrom}
            onChange={(event) => setFilter('dateFrom', event.target.value)}
            className="h-9 w-auto text-sm"
            aria-label="Invoices from date"
          />
          <Input
            type="date"
            value={filters.dateTo}
            onChange={(event) => setFilter('dateTo', event.target.value)}
            className="h-9 w-auto text-sm"
            aria-label="Invoices to date"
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
          unit="invoices"
          meta={invoices.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching invoices' : 'No invoices yet',
            description: isFiltered
              ? 'Try a different search term, customer or date range.'
              : 'Record your first sale to start building sales history.',
            action: isFiltered ? undefined : (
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
