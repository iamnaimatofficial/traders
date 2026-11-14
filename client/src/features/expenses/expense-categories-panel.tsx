import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Pencil, ReceiptText } from 'lucide-react';
import { z } from 'zod';
import { Badge } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { ListNameCell, ReferenceListCard } from '@/components/ui/reference-list-card';
import type { Column } from '@/components/ui/data-table';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { useListFilters } from '@/lib/use-list-filters';
import { requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import {
  createExpenseCategory,
  expenseCategoriesQueryKey,
  fetchExpenseCategories,
  updateExpenseCategory,
} from './expenses.api';
import type { ExpenseCategoriesQuery, ExpenseCategory } from './expenses.api';

const PAGE_SIZE = 10;

/**
 * Expense headings — rent, electricity, salaries — are configurable data, not a
 * fixed list. A standard set is created at first-run setup, but which headings a
 * business uses is its own business, so they can be renamed, deactivated or
 * added to. Recorded expenses keep pointing at a deactivated heading, so an
 * earlier month's summary does not change under the reader.
 */
export function ExpenseCategoriesPanel() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as ExpenseCategoriesQuery['status'],
  });

  const [editing, setEditing] = useState<ExpenseCategory | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: ExpenseCategoriesQuery = {
    search: debouncedSearch,
    status: filters.status,
    page,
    pageSize: PAGE_SIZE,
  };

  const categories = useQuery({
    queryKey: expenseCategoriesQueryKey(query),
    queryFn: ({ signal }) => fetchExpenseCategories(query, signal),
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<ExpenseCategory>[] = [
    {
      key: 'name',
      header: 'Expense category',
      render: (row) => <ListNameCell name={row.name} />,
    },
    {
      key: 'expenseCount',
      priority: 2,
      header: 'Expenses',
      align: 'right',
      className: 'tabular',
      render: (row) => row.expenseCount,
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
      nouns="expense categories"
      noun="expense category"
      icon={ReceiptText}
      title="Expense categories"
      description="Headings for the shop's running costs. Deactivating one keeps recorded expenses unchanged."
      addLabel="Add category"
      emptyDescription="Add at least one heading — an expense cannot be recorded without one."
      onAdd={openCreate}
      columns={columns}
      rows={categories.data?.data}
      rowKey={(row) => row.id}
      meta={categories.data?.meta}
      isPending={categories.isPending}
      isError={categories.isError}
      error={categories.error}
      onRetry={() => void categories.refetch()}
      onPageChange={setPage}
      search={search}
      onSearchChange={setSearch}
      status={filters.status}
      onStatusChange={(value) => setFilter('status', value)}
      isFiltered={isFiltered}
    >
      {dialogOpen && (
        <ExpenseCategoryFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} category={editing} />
      )}
    </ReferenceListCard>
  );
}

const formSchema = z.object({
  name: requiredText('Category name', { min: 2, max: 60 }),
  active: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['name', 'active'] as const;

function ExpenseCategoryFormDialog({
  open,
  onClose,
  category,
}: {
  open: boolean;
  onClose: () => void;
  category: ExpenseCategory | null;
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
    reset(category ? { name: category.name, active: category.active } : { name: '', active: true });
  }, [open, category, reset]);

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      category
        ? updateExpenseCategory(category.id, {
            ...(values.name === category.name ? {} : { name: values.name }),
            ...(values.active === category.active ? {} : { active: values.active }),
          })
        : createExpenseCategory(values),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['expense-categories'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const inUse = (category?.expenseCount ?? 0) > 0;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={category ? `Edit ${category.name}` : 'Add expense category'}
      description={
        inUse
          ? `${category?.expenseCount} expense(s) use this heading. Deactivating it leaves them unchanged but stops new ones.`
          : undefined
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={category ? 'Save changes' : 'Create category'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={category !== null && !form.formState.isDirty}
      formError={formError}
    >
      <Field label="Category name" required error={form.formState.errors.name?.message} span="full">
        {(controlProps) => (
          <Input {...controlProps} autoComplete="off" placeholder="Electricity" {...form.register('name')} />
        )}
      </Field>

      <ActiveToggle register={form.register('active')} hint="Inactive headings cannot be used for new expenses." />
    </FormDialog>
  );
}
