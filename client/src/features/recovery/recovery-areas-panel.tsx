import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Pencil } from 'lucide-react';
import { z } from 'zod';
import { Badge } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/field';
import { Select } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { ReferenceListCard } from '@/components/ui/reference-list-card';
import type { Column } from '@/components/ui/data-table';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { useListFilters } from '@/lib/use-list-filters';
import { blankToNull, optionalTextInput, requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import {
  ROUTE_DAYS,
  ROUTE_DAY_LABELS,
  createRecoveryArea,
  fetchRecoveryAreas,
  recoveryAreasQueryKey,
  updateRecoveryArea,
} from './recovery.api';
import type { RecoveryArea, RecoveryAreasQuery } from './recovery.api';

const PAGE_SIZE = 10;

/**
 * Recovery areas: the rounds a collector walks, and the day each is walked.
 *
 * Configurable data rather than an enum — every business names its own areas.
 * Deactivating one leaves the customers on it exactly as they were; it only
 * stops new assignments and hides the round from the challan picker.
 */
export function RecoveryAreasPanel() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as RecoveryAreasQuery['status'],
  });

  const [editing, setEditing] = useState<RecoveryArea | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: RecoveryAreasQuery = {
    search: debouncedSearch,
    status: filters.status,
    routeDay: 'all',
    page,
    pageSize: PAGE_SIZE,
  };

  const areas = useQuery({
    queryKey: recoveryAreasQueryKey(query),
    queryFn: ({ signal }) => fetchRecoveryAreas(query, signal),
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<RecoveryArea>[] = [
    {
      key: 'name',
      header: 'Area',
      render: (row) => (
        <>
          <span className="block font-medium">{row.name}</span>
          {row.notes && <span className="block text-caption text-ink-muted">{row.notes}</span>}
        </>
      ),
    },
    {
      key: 'routeDay',
      header: 'Route day',
      render: (row) => ROUTE_DAY_LABELS[row.routeDay],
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
      nouns="areas"
      title="Recovery areas"
      description="The rounds a collector walks and the day each is walked. Customers are assigned to an area on their own record."
      addLabel="Add area"
      emptyDescription="Add an area to start building recovery rounds."
      onAdd={openCreate}
      columns={columns}
      rows={areas.data?.data}
      rowKey={(row) => row.id}
      meta={areas.data?.meta}
      isPending={areas.isPending}
      isError={areas.isError}
      error={areas.error}
      onRetry={() => void areas.refetch()}
      onPageChange={setPage}
      search={search}
      onSearchChange={setSearch}
      status={filters.status}
      onStatusChange={(value) => setFilter('status', value)}
      isFiltered={isFiltered}
    >
      {dialogOpen && <AreaFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} area={editing} />}
    </ReferenceListCard>
  );
}

const formSchema = z.object({
  name: requiredText('Area name', { min: 2, max: 80 }),
  routeDay: z.enum(ROUTE_DAYS, { errorMap: () => ({ message: 'Choose the day this route is walked.' }) }),
  notes: optionalTextInput('Notes', 500),
  active: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['name', 'routeDay', 'notes', 'active'] as const;

function AreaFormDialog({
  open,
  onClose,
  area,
}: {
  open: boolean;
  onClose: () => void;
  area: RecoveryArea | null;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: '', routeDay: 'MONDAY', notes: '', active: true },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      area
        ? { name: area.name, routeDay: area.routeDay, notes: area.notes ?? '', active: area.active }
        : { name: '', routeDay: 'MONDAY', notes: '', active: true },
    );
  }, [open, area, reset]);

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      area
        ? updateRecoveryArea(area.id, {
            ...(values.name === area.name ? {} : { name: values.name }),
            ...(values.routeDay === area.routeDay ? {} : { routeDay: values.routeDay }),
            ...(blankToNull(values.notes) === area.notes ? {} : { notes: blankToNull(values.notes) }),
            ...(values.active === area.active ? {} : { active: values.active }),
          })
        : createRecoveryArea({
            name: values.name,
            routeDay: values.routeDay,
            notes: blankToNull(values.notes),
            active: values.active,
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['recovery-areas'] });
      // The challan reads the area, so a rename or a day change must not leave
      // a stale sheet on screen.
      await queryClient.invalidateQueries({ queryKey: ['recovery'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const inUse = (area?.customerCount ?? 0) > 0;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={area ? `Edit ${area.name}` : 'Add area'}
      description={
        inUse
          ? `${area?.customerCount} customer(s) are on this round. Deactivating it leaves them unchanged but stops new assignments.`
          : undefined
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={area ? 'Save changes' : 'Create area'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={area !== null && !form.formState.isDirty}
      formError={formError}
    >
      <Field label="Area name" required error={form.formState.errors.name?.message}>
        {(controlProps) => (
          <Input {...controlProps} autoComplete="off" placeholder="Iqbal Town" {...form.register('name')} />
        )}
      </Field>

      <Field
        label="Route day"
        required
        description="The day this round is walked."
        error={form.formState.errors.routeDay?.message}
      >
        {(controlProps) => (
          <Select {...controlProps} {...form.register('routeDay')}>
            {ROUTE_DAYS.map((day) => (
              <option key={day} value={day}>
                {ROUTE_DAY_LABELS[day]}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label="Notes" error={form.formState.errors.notes?.message} span="full">
        {(controlProps) => (
          <Textarea {...controlProps} rows={2} placeholder="Collect before 2pm — shops close early." {...form.register('notes')} />
        )}
      </Field>

      <ActiveToggle register={form.register('active')} hint="Inactive areas cannot be assigned to new customers." />
    </FormDialog>
  );
}
