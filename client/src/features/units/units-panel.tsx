import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Pencil, Ruler } from 'lucide-react';
import { z } from 'zod';
import { Badge } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { ListNameCell, ReferenceListCard } from '@/components/ui/reference-list-card';
import type { Column } from '@/components/ui/data-table';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { useListFilters } from '@/lib/use-list-filters';
import { useServerErrors } from '@/lib/use-server-errors';
import { createUnit, fetchUnits, unitsQueryKey, updateUnit } from './units.api';
import type { Unit, UnitsQuery } from './units.api';

const PAGE_SIZE = 10;

/**
 * Units of measure are configurable data rather than a fixed list. A standard
 * set — pcs, ctn, bundle, kg — is created at first-run setup as starting
 * values, but nothing in the system branches on those names: they can be
 * renamed, deactivated or added to freely. Products refer to them as a base
 * unit and as selling units.
 */
export function UnitsPanel() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as UnitsQuery['status'],
  });

  const [editing, setEditing] = useState<Unit | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: UnitsQuery = { search: debouncedSearch, status: filters.status, page, pageSize: PAGE_SIZE };

  const units = useQuery({
    queryKey: unitsQueryKey(query),
    queryFn: ({ signal }) => fetchUnits(query, signal),
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<Unit>[] = [
    {
      key: 'name',
      header: 'Unit',
      render: (row) => <ListNameCell name={row.name} />,
    },
    {
      key: 'productCount',
      priority: 2,
      header: 'Products',
      align: 'right',
      className: 'tabular',
      render: (row) => row.productCount,
    },
    {
      key: 'status',
      align: 'center',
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
    <ReferenceListCard
      nouns="units"
      noun="unit"
      icon={Ruler}
      title="Units"
      description="How products are counted and sold — pcs, ctn, bundle, kg. Deactivating one keeps existing products unchanged."
      addLabel="Add unit"
      emptyDescription="Add at least one unit — a product cannot be created without one."
      onAdd={openCreate}
      columns={columns}
      rows={units.data?.data}
      rowKey={(row) => row.id}
      meta={units.data?.meta}
      isPending={units.isPending}
      isError={units.isError}
      error={units.error}
      onRetry={() => void units.refetch()}
      onPageChange={setPage}
      search={search}
      onSearchChange={setSearch}
      status={filters.status}
      onStatusChange={(value) => setFilter('status', value)}
      isFiltered={isFiltered}
    >
      {dialogOpen && <UnitFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} unit={editing} />}
    </ReferenceListCard>
  );
}

const formSchema = z.object({
  name: z.string().trim().min(1, 'Unit name is required.').max(20, 'Unit name must be 20 characters or fewer.'),
  active: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['name', 'active'] as const;

function UnitFormDialog({ open, onClose, unit }: { open: boolean; onClose: () => void; unit: Unit | null }) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: '', active: true },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(unit ? { name: unit.name, active: unit.active } : { name: '', active: true });
  }, [open, unit, reset]);

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      unit
        ? updateUnit(unit.id, {
            ...(values.name === unit.name ? {} : { name: values.name }),
            ...(values.active === unit.active ? {} : { active: values.active }),
          })
        : createUnit(values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['units'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const inUse = (unit?.productCount ?? 0) > 0;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={unit ? `Edit ${unit.name}` : 'Add unit'}
      description={
        inUse
          ? `${unit?.productCount} product(s) use this unit. Deactivating it leaves them unchanged but stops new assignments.`
          : undefined
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={unit ? 'Save changes' : 'Create unit'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={unit !== null && !form.formState.isDirty}
      formError={formError}
    >
      <Field
        label="Unit name"
        required
        description="Short — it prints in a narrow column on the invoice."
        error={form.formState.errors.name?.message}
        span="full"
      >
        {(controlProps) => <Input {...controlProps} autoComplete="off" placeholder="ctn" {...form.register('name')} />}
      </Field>

      <ActiveToggle register={form.register('active')} hint="Inactive units cannot be assigned to new products." />
    </FormDialog>
  );
}
