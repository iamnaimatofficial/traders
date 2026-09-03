import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { BookOpen, Pencil, Plus } from 'lucide-react';
import { z } from 'zod';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/field';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button } from '@/components/ui/button';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { useListFilters } from '@/lib/use-list-filters';
import { formatMoney } from '@/lib/format';
import { blankToNull, moneyInput, optionalTextInput, requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { LedgerDialog } from '@/features/payments/ledger-dialog';
import type { OutstandingRow } from '@/features/payments/payments.api';
import { createSupplier, fetchSuppliers, suppliersQueryKey, updateSupplier } from './suppliers.api';
import type { Supplier, SuppliersQuery } from './suppliers.api';

const PAGE_SIZE = 15;

export function SuppliersPage() {
  const { isAdmin } = useSession();
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as SuppliersQuery['status'],
  });

  const [editing, setEditing] = useState<Supplier | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [ledgerFor, setLedgerFor] = useState<OutstandingRow | null>(null);

  /** Adapts a supplier record to the shape the shared ledger dialog expects. */
  const openLedger = (supplier: Supplier) =>
    setLedgerFor({
      partyId: supplier.id,
      name: supplier.companyName,
      contact: supplier.contactPerson,
      // Header only; the dialog fetches the authoritative balance itself.
      balance: '0',
      creditLimit: null,
      active: supplier.active,
      lastMovementAt: null,
    });

  const query: SuppliersQuery = {
    search: debouncedSearch,
    status: filters.status,
    page,
    pageSize: PAGE_SIZE,
  };

  const suppliers = useQuery({
    queryKey: suppliersQueryKey(query),
    queryFn: ({ signal }) => fetchSuppliers(query, signal),
    placeholderData: keepPreviousData,
  });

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
      key: 'status',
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
          <Button size="sm" variant="ghost" onClick={() => openLedger(row)}>
            <BookOpen aria-hidden className="h-3.5 w-3.5" />
            Ledger
          </Button>
          {isAdmin && (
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
          isAdmin ? (
            <Button size="sm" onClick={openCreate}>
              <Plus aria-hidden className="h-4 w-4" />
              Add supplier
            </Button>
          ) : undefined
        }
      />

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
              : isAdmin
                ? 'Add your first supplier to start tracking what you owe.'
                : 'An administrator has not added any suppliers yet.',
            action:
              isFiltered || !isAdmin ? undefined : (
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

      {/* Mounted only while open, so each session starts from clean state. */}
      {ledgerFor && (
        <LedgerDialog
          open
          onClose={() => setLedgerFor(null)}
          partyType="SUPPLIER"
          party={ledgerFor}
          currency={currency}
        />
      )}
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
