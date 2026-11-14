import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { CreditCard, Pencil } from 'lucide-react';
import { z } from 'zod';
import { Badge } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { ListNameCell, ReferenceListCard } from '@/components/ui/reference-list-card';
import type { Column } from '@/components/ui/data-table';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { useListFilters } from '@/lib/use-list-filters';
import { useServerErrors } from '@/lib/use-server-errors';
import {
  createPaymentMethod,
  fetchPaymentMethods,
  paymentMethodsQueryKey,
  updatePaymentMethod,
} from './payment-methods.api';
import type { PaymentMethod, PaymentMethodsQuery } from './payment-methods.api';

const PAGE_SIZE = 10;

/**
 * Payment methods are configurable data, like units and categories. A standard
 * set — Cash, Bank, Other — is created at first-run setup, and a shop settling
 * by cheque or a mobile wallet adds its own.
 *
 * One flag here changes a reported number: `isCash` decides what counts towards
 * cash in hand, the cash book and the daily cash summary. It applies to
 * everything ever recorded against the method, not only to new entries, so the
 * panel shows how much history each method carries.
 */
export function PaymentMethodsPanel() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as PaymentMethodsQuery['status'],
  });

  const [editing, setEditing] = useState<PaymentMethod | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: PaymentMethodsQuery = {
    search: debouncedSearch,
    status: filters.status,
    page,
    pageSize: PAGE_SIZE,
  };

  const methods = useQuery({
    queryKey: paymentMethodsQueryKey(query),
    queryFn: ({ signal }) => fetchPaymentMethods(query, signal),
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<PaymentMethod>[] = [
    {
      key: 'name',
      header: 'Method',
      render: (row) => <ListNameCell name={row.name} />,
    },
    {
      key: 'isCash',
      align: 'center',
      header: 'Counts as cash',
      /*
       * Deliberately not "Cash" / "Not cash": a method is itself often named
       * Cash, and a badge repeating the row's own name reads as decoration
       * rather than as an answer to the column's question.
       */
      render: (row) => (
        <Badge tone={row.isCash ? 'success' : 'neutral'}>{row.isCash ? 'Counted' : 'Not counted'}</Badge>
      ),
    },
    {
      key: 'usageCount',
      priority: 2,
      header: 'Entries',
      align: 'right',
      className: 'tabular',
      render: (row) => row.usageCount,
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
      nouns="payment methods"
      noun="payment method"
      icon={CreditCard}
      title="Payment methods"
      description="How money is received and paid out. Only methods marked as cash count towards cash in hand and the cash book."
      addLabel="Add method"
      emptyDescription="Add at least one method — a receipt or expense has to record how the money moved."
      onAdd={openCreate}
      columns={columns}
      rows={methods.data?.data}
      rowKey={(row) => row.id}
      meta={methods.data?.meta}
      isPending={methods.isPending}
      isError={methods.isError}
      error={methods.error}
      onRetry={() => void methods.refetch()}
      onPageChange={setPage}
      search={search}
      onSearchChange={setSearch}
      status={filters.status}
      onStatusChange={(value) => setFilter('status', value)}
      isFiltered={isFiltered}
    >
      {dialogOpen && (
        <PaymentMethodFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} method={editing} />
      )}
    </ReferenceListCard>
  );
}

const formSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Payment method name must be at least 2 characters.')
    .max(30, 'Payment method name must be 30 characters or fewer.'),
  isCash: z.boolean(),
  active: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['name', 'isCash', 'active'] as const;

function PaymentMethodFormDialog({
  open,
  onClose,
  method,
}: {
  open: boolean;
  onClose: () => void;
  method: PaymentMethod | null;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    // A new method is not cash unless it is said to be: wrongly counting one
    // overstates the drawer, while wrongly leaving one out merely understates
    // it and shows up the moment somebody counts.
    defaultValues: { name: '', isCash: false, active: true },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      method
        ? { name: method.name, isCash: method.isCash, active: method.active }
        : { name: '', isCash: false, active: true },
    );
  }, [open, method, reset]);

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      method
        ? updatePaymentMethod(method.id, {
            ...(values.name === method.name ? {} : { name: values.name }),
            ...(values.isCash === method.isCash ? {} : { isCash: values.isCash }),
            ...(values.active === method.active ? {} : { active: values.active }),
          })
        : createPaymentMethod(values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['payment-methods'] });
      // Cash in hand and both cash reports read `isCash`, so a change here
      // rewrites figures shown elsewhere. Drop what depends on them.
      await queryClient.invalidateQueries({ queryKey: ['dashboard'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const entries = method?.usageCount ?? 0;
  const cashChanged = method !== null && form.watch('isCash') !== method.isCash;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={method ? `Edit ${method.name}` : 'Add payment method'}
      /*
       * Un-ticking "counts as cash" on a method with history does not only
       * change what happens next — every receipt and expense already recorded
       * against it leaves the cash figures too. Say so before it is saved, with
       * the number of entries, rather than leaving the drawer to disagree with
       * the screen.
       */
      description={
        cashChanged && entries > 0
          ? `${entries} recorded entr${entries === 1 ? 'y' : 'ies'} use this method. Saving this re-counts all of them, so cash in hand and the cash book will change.`
          : entries > 0
            ? `${entries} recorded entr${entries === 1 ? 'y' : 'ies'} use this method. Deactivating it leaves them unchanged but stops new ones.`
            : undefined
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={method ? 'Save changes' : 'Create method'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={method !== null && !form.formState.isDirty}
      formError={formError}
    >
      <Field
        label="Method name"
        required
        description="As it should read on a receipt — Cash, Bank, Cheque, EasyPaisa."
        error={form.formState.errors.name?.message}
        span="full"
      >
        {(controlProps) => (
          <Input {...controlProps} autoComplete="off" placeholder="Cheque" {...form.register('name')} />
        )}
      </Field>

      {/* A plain checkbox rather than a Field: there is no label/control pair to
          align, and the explanation belongs beside the box. */}
      <label className="flex items-center gap-2.5 text-sm font-medium md:col-span-2">
        <input
          type="checkbox"
          className="h-4 w-4 rounded border-input accent-primary"
          {...form.register('isCash')}
        />
        Counts as cash in hand
        <span className="text-xs font-normal text-muted-foreground">
          Tick it for money that reaches the drawer. A bank transfer or a cheque does not, so it stays out of
          cash in hand and the cash book.
        </span>
      </label>

      <ActiveToggle
        register={form.register('active')}
        hint="Inactive methods stay on past records but cannot be chosen for new ones."
      />
    </FormDialog>
  );
}
