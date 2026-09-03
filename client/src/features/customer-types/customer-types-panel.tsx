import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Pencil, Plus } from 'lucide-react';
import { z } from 'zod';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button } from '@/components/ui/button';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { useListFilters } from '@/lib/use-list-filters';
import { requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import {
  createCustomerType,
  customerTypesQueryKey,
  fetchCustomerTypes,
  updateCustomerType,
} from './customer-types.api';
import type { CustomerType, CustomerTypesQuery } from './customer-types.api';

const PAGE_SIZE = 10;

/**
 * Customer types are configurable data rather than a fixed list. "Regular" and
 * "Wholesale" are created at first-run setup as starting values, but nothing in
 * the system branches on those names — they can be renamed, deactivated or
 * added to freely.
 */
export function CustomerTypesPanel() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as CustomerTypesQuery['status'],
  });

  const [editing, setEditing] = useState<CustomerType | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: CustomerTypesQuery = {
    search: debouncedSearch,
    status: filters.status,
    page,
    pageSize: PAGE_SIZE,
  };

  const types = useQuery({
    queryKey: customerTypesQueryKey(query),
    queryFn: ({ signal }) => fetchCustomerTypes(query, signal),
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<CustomerType>[] = [
    {
      key: 'name',
      header: 'Customer type',
      render: (row) => <span className="font-medium">{row.name}</span>,
    },
    {
      key: 'customerCount',
      priority: 2,
      header: 'Customers',
      align: 'right',
      className: 'tabular',
      render: (row) => row.customerCount,
    },
    {
      key: 'status', align: 'center',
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
    <Card>
      <CardHeader
        title="Customer types"
        description="Classifications used when recording a customer. Deactivating one keeps existing customers unchanged."
        actions={
          <Button size="sm" onClick={openCreate}>
            <Plus aria-hidden className="h-4 w-4" />
            Add type
          </Button>
        }
      />

      <ListToolbar
        search={search}
        onSearchChange={setSearch}
        searchLabel="Search customer types"
        placeholder="Search customer types…"
      >
        <FilterSelect
          label="Filter by status"
          value={filters.status}
          onChange={(event) => setFilter('status', event.target.value as CustomerTypesQuery['status'])}
        >
          <option value="all">All statuses</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </FilterSelect>
      </ListToolbar>

      <DataTable
        columns={columns}
        rows={types.data?.data}
        rowKey={(row) => row.id}
        isPending={types.isPending}
        isError={types.isError}
        error={types.error}
        onRetry={() => void types.refetch()}
        loadingLabel="Loading customer types…"
        skeletonRows={6}
        stickyHeader
        scrollLabel="Customer types, scrollable"
        unit="customer types"
        meta={types.data?.meta}
        onPageChange={setPage}
        empty={{
          title: isFiltered ? 'No matching customer types' : 'No customer types yet',
          description: isFiltered
            ? 'Try a different search term or filter.'
            : 'Add at least one type — a customer cannot be created without one.',
          action: isFiltered ? undefined : (
            <Button size="sm" onClick={openCreate}>
              <Plus aria-hidden className="h-4 w-4" />
              Add type
            </Button>
          ),
        }}
      />

      {/* Mounted only while open, so each session starts from clean state.
          Resetting it afterwards in an effect writes state after a render has
          already committed, which is what the React Compiler lint rules flag. */}
      {dialogOpen && (
        <CustomerTypeFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} customerType={editing} />
      )}
    </Card>
  );
}

const formSchema = z.object({
  name: requiredText('Customer type name', { min: 2, max: 60 }),
  active: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['name', 'active'] as const;

function CustomerTypeFormDialog({
  open,
  onClose,
  customerType,
}: {
  open: boolean;
  onClose: () => void;
  customerType: CustomerType | null;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: '', active: true },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(customerType ? { name: customerType.name, active: customerType.active } : { name: '', active: true });
  }, [open, customerType, reset]);

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      customerType
        ? updateCustomerType(customerType.id, {
            ...(values.name === customerType.name ? {} : { name: values.name }),
            ...(values.active === customerType.active ? {} : { active: values.active }),
          })
        : createCustomerType(values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['customer-types'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const inUse = (customerType?.customerCount ?? 0) > 0;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={customerType ? `Edit ${customerType.name}` : 'Add customer type'}
      description={
        inUse
          ? `${customerType?.customerCount} customer(s) use this type. Deactivating it leaves them unchanged but stops new assignments.`
          : undefined
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={customerType ? 'Save changes' : 'Create type'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={customerType !== null && !form.formState.isDirty}
      formError={formError}
    >
      <Field label="Type name" required error={form.formState.errors.name?.message} span="full">
        {(controlProps) => (
          <Input {...controlProps} autoComplete="off" placeholder="Wholesale" {...form.register('name')} />
        )}
      </Field>

      <ActiveToggle register={form.register('active')} hint="Inactive types cannot be assigned to new customers." />
    </FormDialog>
  );
}
