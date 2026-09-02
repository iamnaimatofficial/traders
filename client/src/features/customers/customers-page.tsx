import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Pencil, Plus } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { formatMoney } from '@/lib/format';
import { activeCustomerTypesQueryKey, fetchActiveCustomerTypes } from '@/features/customer-types/customer-types.api';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { customersQueryKey, fetchCustomers } from './customers.api';
import type { Customer, CustomersQuery } from './customers.api';
import { CustomerFormDialog } from './customer-form-dialog';

const PAGE_SIZE = 15;

export function CustomersPage() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as CustomersQuery['status'],
    typeId: 'all',
  });

  const [editing, setEditing] = useState<Customer | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: CustomersQuery = {
    search: debouncedSearch,
    status: filters.status,
    typeId: filters.typeId,
    page,
    pageSize: PAGE_SIZE,
  };

  const customers = useQuery({
    queryKey: customersQueryKey(query),
    queryFn: ({ signal }) => fetchCustomers(query, signal),
    // Keeps the current page visible while the next one loads, so the table does
    // not collapse to a spinner on every filter change.
    placeholderData: keepPreviousData,
  });

  const customerTypes = useQuery({
    queryKey: activeCustomerTypesQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerTypes(signal),
    staleTime: 5 * 60_000,
  });

  // Amounts are displayed in the configured business currency; the figures
  // themselves come from the server unchanged.
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<Customer>[] = [
    {
      key: 'name',
      header: 'Customer',
      render: (row) => (
        <>
          <span className="block font-medium">{row.name}</span>
          <span className="block text-xs text-muted-foreground">{row.phone ?? 'No phone number'}</span>
        </>
      ),
    },
    { key: 'type', header: 'Type', render: (row) => row.type.name },
    {
      key: 'openingBalance',
      header: 'Opening balance',
      align: 'right',
      className: 'tabular',
      render: (row) => formatMoney(row.openingBalance, currency),
    },
    {
      key: 'creditLimit',
      header: 'Credit limit',
      align: 'right',
      className: 'tabular',
      render: (row) => (row.creditLimit === null ? <span className="text-muted-foreground">—</span> : formatMoney(row.creditLimit, currency)),
    },
    {
      key: 'status',
      header: 'Status',
      render: (row) => <Badge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</Badge>,
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => (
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
      ),
    },
  ];

  return (
    <>
      <PageHeading
        title="Customers"
        description="Customer records, classifications, opening balances and credit limits."
        actions={
          <Button size="sm" onClick={openCreate}>
            <Plus aria-hidden className="h-4 w-4" />
            Add customer
          </Button>
        }
      />

      <Card>
        <CardHeader title="All customers" description="Sales history and payments become available in a later release." />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search customers"
          placeholder="Search by name, phone or address…"
        >
          <Select
            value={filters.typeId}
            onChange={(event) => setFilter('typeId', event.target.value)}
            className="h-9 w-auto text-sm"
            aria-label="Filter by customer type"
          >
            <option value="all">All types</option>
            {(customerTypes.data ?? []).map((type) => (
              <option key={type.id} value={type.id}>
                {type.name}
              </option>
            ))}
          </Select>

          <Select
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value as CustomersQuery['status'])}
            className="h-9 w-auto text-sm"
            aria-label="Filter by status"
          >
            <option value="all">All statuses</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </Select>
        </ListToolbar>

        <DataTable
          columns={columns}
          rows={customers.data?.data}
          rowKey={(row) => row.id}
          isPending={customers.isPending}
          isError={customers.isError}
          error={customers.error}
          onRetry={() => void customers.refetch()}
          loadingLabel="Loading customers…"
          unit="customers"
          meta={customers.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching customers' : 'No customers yet',
            description: isFiltered
              ? 'Try a different search term or filter.'
              : 'Add your first customer to start recording sales against them.',
            action: isFiltered ? undefined : (
              <Button size="sm" onClick={openCreate}>
                <Plus aria-hidden className="h-4 w-4" />
                Add customer
              </Button>
            ),
          }}
        />
      </Card>

      <CustomerFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} customer={editing} />
    </>
  );
}
