import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { BookOpen, Building2, Pencil, PiggyBank, Plus, Truck, Wallet } from 'lucide-react';
import { z } from 'zod';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/field';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button, ButtonLink } from '@/components/ui/button';
import { ledgerPath } from '@/features/payments/ledger-page';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { MoneyText } from '@/components/ui/money-text';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { useListFilters } from '@/lib/use-list-filters';
import { formatMoney } from '@/lib/format';
import { blankToNull, moneyInput, optionalTextInput, requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import {
  createSupplier,
  fetchSupplierStats,
  fetchSuppliers,
  supplierStatsQueryKey,
  suppliersQueryKey,
  updateSupplier,
} from './suppliers.api';
import type { Supplier, SupplierScope, SuppliersQuery } from './suppliers.api';

const PAGE_SIZE = 15;

export function SuppliersPage() {
  const { can } = useSession();
  const canManage = can(PERMISSIONS.SUPPLIERS_MANAGE);
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as SuppliersQuery['status'],
  });

  const [editing, setEditing] = useState<Supplier | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);


  // The band takes every filter the list has: whether a supplier is active is who
  // is in the list, so "8 suppliers" has to mean the 8 rows.
  const scope: SupplierScope = { search: debouncedSearch, status: filters.status };

  const query: SuppliersQuery = {
    ...scope,
    page,
    pageSize: PAGE_SIZE,
  };

  const suppliers = useQuery({
    queryKey: suppliersQueryKey(query),
    queryFn: ({ signal }) => fetchSuppliers(query, signal),
    placeholderData: keepPreviousData,
  });

  const stats = useQuery({
    queryKey: supplierStatsQueryKey(scope),
    queryFn: ({ signal }) => fetchSupplierStats(scope, signal),
    // Keep the last answer up while a new filter's is on its way, so the band
    // dims rather than collapsing to bars on every keystroke in the search box.
    placeholderData: keepPreviousData,
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const scopeLabels = [
    filters.status === 'all' ? 'All suppliers' : filters.status === 'active' ? 'Active only' : 'Inactive only',
    debouncedSearch ? `“${debouncedSearch}”` : null,
  ].filter((part): part is string => part !== null);
  const totals = stats.data;

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<Supplier>[] = [
    {
      key: 'companyName',
      header: 'Supplier',
      render: (row) => (
        <>
          <span className="block font-medium">{row.companyName}</span>
          <span className="block text-xs text-muted-foreground">{row.contactPerson ?? 'No contact person'}</span>
          {/* The phone column is hidden below md, so the number resurfaces here
              rather than simply disappearing on a narrow screen. */}
          {row.phone && <span className="block text-xs text-muted-foreground md:hidden">{row.phone}</span>}
        </>
      ),
    },
    {
      key: 'phone',
      priority: 2,
      header: 'Phone',
      render: (row) => row.phone ?? <span className="text-muted-foreground">—</span>,
    },
    {
      key: 'openingBalance',
      priority: 3,
      header: 'Opening payable',
      align: 'right',
      className: 'tabular',
      render: (row) => formatMoney(row.openingBalance, currency),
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
      // Reading a ledger is open to any signed-in user; editing a supplier is
      // administrator-only on the server, so that button is not offered to
      // Staff. The server rejects the request regardless of what the UI shows.
      render: (row) => (
        <div className="flex justify-end gap-1">
          <ButtonLink variant="ghost" to={ledgerPath('SUPPLIER', row.id)}>
            <BookOpen aria-hidden className="h-3.5 w-3.5" />
            Ledger
          </ButtonLink>
          {canManage && (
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
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeading
        title="Suppliers"
        description="Supplier contacts and the payables carried in from your previous records."
        actions={
          canManage ? (
            <Button size="sm" onClick={openCreate}>
              <Plus aria-hidden className="h-4 w-4" />
              Add supplier
            </Button>
          ) : undefined
        }
      />

      <KpiBand
        label="Supplier totals"
        scope={scopeLabels}
        isPending={stats.isPending}
        isRefreshing={stats.isPlaceholderData}
        isError={stats.isError}
        onRetry={() => void stats.refetch()}
      >
        <KpiCard
          icon={Building2}
          tint="indigo"
          label="Suppliers"
          value={totals?.suppliers}
          detail={totals ? `${totals.active} active, ${totals.inactive} inactive` : undefined}
        />
        <KpiCard
          icon={Wallet}
          tint="amber"
          label="Payable"
          value={totals ? <MoneyText value={totals.payable} currency={currency} /> : undefined}
          detail={totals ? `owed to ${totals.owed} supplier${totals.owed === 1 ? '' : 's'}` : undefined}
        />
        <KpiCard
          icon={Truck}
          tint="indigo"
          label="Suppliers owed"
          value={totals?.owed}
          detail={totals ? `of ${totals.suppliers} in this list` : undefined}
        />
        <KpiCard
          icon={PiggyBank}
          tint="indigo"
          label="Paid ahead"
          value={totals ? <MoneyText value={totals.advance} currency={currency} /> : undefined}
          detail={totals ? `${totals.inAdvance} supplier${totals.inAdvance === 1 ? '' : 's'} in advance` : undefined}
        />
      </KpiBand>

      <Card>
        <CardHeader
          title="All suppliers"
          description="Open a ledger to see the charges and payments behind a balance, or record a payment against it."
        />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search suppliers"
          placeholder="Search by company, contact or phone…"
        >
          <FilterSelect
            label="Filter by status"
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value as SuppliersQuery['status'])}
          >
            <option value="all">All statuses</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </FilterSelect>
        </ListToolbar>

        <DataTable
          columns={columns}
          rows={suppliers.data?.data}
          rowKey={(row) => row.id}
          isPending={suppliers.isPending}
          isError={suppliers.isError}
          error={suppliers.error}
          onRetry={() => void suppliers.refetch()}
          loadingLabel="Loading suppliers…"
          skeletonRows={8}
          stickyHeader
          scrollLabel="Suppliers, scrollable"
          unit="suppliers"
          meta={suppliers.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching suppliers' : 'No suppliers yet',
            description: isFiltered
              ? 'Try a different search term or filter.'
              : canManage
                ? 'Add your first supplier to start tracking what you owe.'
                : 'An administrator has not added any suppliers yet.',
            action:
              isFiltered || !canManage ? undefined : (
                <Button size="sm" onClick={openCreate}>
                  <Plus aria-hidden className="h-4 w-4" />
                  Add supplier
                </Button>
              ),
          }}
        />
      </Card>

      {/* Mounted only while open, so each session starts from clean state.
          Resetting it afterwards in an effect writes state after a render has
          already committed, which is what the React Compiler lint rules flag. */}
      {dialogOpen && <SupplierFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} supplier={editing} />}

    </>
  );
}

const supplierFormSchema = z.object({
  companyName: requiredText('Company name'),
  contactPerson: optionalTextInput('Contact person', 150),
  phone: optionalTextInput('Phone number', 50),
  address: optionalTextInput('Address', 500),
  openingBalance: moneyInput('Opening balance'),
  notes: optionalTextInput('Notes', 1000),
  active: z.boolean(),
});

type SupplierFormValues = z.infer<typeof supplierFormSchema>;

const FIELDS = ['companyName', 'contactPerson', 'phone', 'address', 'openingBalance', 'notes', 'active'] as const;

const emptyValues: SupplierFormValues = {
  companyName: '',
  contactPerson: '',
  phone: '',
  address: '',
  openingBalance: '',
  notes: '',
  active: true,
};

/**
 * Create/edit dialog for a supplier. As with customers, the opening balance is
 * written as a ledger entry at creation and therefore cannot be edited here.
 */
function SupplierFormDialog({
  open,
  onClose,
  supplier,
}: {
  open: boolean;
  onClose: () => void;
  supplier: Supplier | null;
}) {
  const isEdit = supplier !== null;
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<SupplierFormValues>({
    resolver: zodResolver(supplierFormSchema),
    defaultValues: emptyValues,
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      supplier
        ? {
            companyName: supplier.companyName,
            contactPerson: supplier.contactPerson ?? '',
            phone: supplier.phone ?? '',
            address: supplier.address ?? '',
            openingBalance: supplier.openingBalance,
            notes: supplier.notes ?? '',
            active: supplier.active,
          }
        : emptyValues,
    );
  }, [open, supplier, reset]);

  const applyServerErrors = useServerErrors<SupplierFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: SupplierFormValues) => {
      if (!supplier) {
        return createSupplier({
          companyName: values.companyName,
          contactPerson: blankToNull(values.contactPerson),
          phone: blankToNull(values.phone),
          address: blankToNull(values.address),
          openingBalance: values.openingBalance.trim() === '' ? '0' : values.openingBalance.trim(),
          notes: blankToNull(values.notes),
          active: values.active,
        });
      }

      return updateSupplier(supplier.id, {
        ...(values.companyName === supplier.companyName ? {} : { companyName: values.companyName }),
        ...(blankToNull(values.contactPerson) === supplier.contactPerson
          ? {}
          : { contactPerson: blankToNull(values.contactPerson) }),
        ...(blankToNull(values.phone) === supplier.phone ? {} : { phone: blankToNull(values.phone) }),
        ...(blankToNull(values.address) === supplier.address ? {} : { address: blankToNull(values.address) }),
        ...(blankToNull(values.notes) === supplier.notes ? {} : { notes: blankToNull(values.notes) }),
        ...(values.active === supplier.active ? {} : { active: values.active }),
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['suppliers'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={supplier ? `Edit ${supplier.companyName}` : 'Add supplier'}
      description={
        supplier
          ? 'The opening payable was recorded when this supplier was created and cannot be changed here.'
          : 'The opening payable is recorded as a ledger entry, so enter it carefully — it cannot be edited afterwards.'
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={supplier ? 'Save changes' : 'Create supplier'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={isEdit && !form.formState.isDirty}
      formError={formError}
    >
      <Field label="Company name" required error={form.formState.errors.companyName?.message} span="full">
        {(controlProps) => <Input {...controlProps} autoComplete="organization" {...form.register('companyName')} />}
      </Field>

      <Field label="Contact person" error={form.formState.errors.contactPerson?.message}>
        {(controlProps) => <Input {...controlProps} autoComplete="off" {...form.register('contactPerson')} />}
      </Field>

      <Field label="Phone" error={form.formState.errors.phone?.message}>
        {(controlProps) => <Input {...controlProps} type="tel" autoComplete="off" {...form.register('phone')} />}
      </Field>

      {!supplier && (
        <Field
          label="Opening payable"
          description="Amount you already owe this supplier. Leave blank for none."
          error={form.formState.errors.openingBalance?.message}
          className="md:col-span-2"
        >
          {(controlProps) => (
            <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('openingBalance')} />
          )}
        </Field>
      )}

      <Field label="Address" error={form.formState.errors.address?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('address')} />}
      </Field>

      <Field label="Notes" error={form.formState.errors.notes?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
      </Field>

      <ActiveToggle
        register={form.register('active')}
        hint="Inactive suppliers stay in history but cannot be selected for new work."
      />
    </FormDialog>
  );
}
