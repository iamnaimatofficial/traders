import { useEffect, useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Pencil, Plus } from 'lucide-react';
import { z } from 'zod';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/field';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button } from '@/components/ui/button';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { ActiveToggle, FormDialog } from '@/components/ui/form-dialog';
import { useListFilters } from '@/lib/use-list-filters';
import { blankToNull, optionalTextInput, requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { categoriesQueryKey, createCategory, fetchCategories, updateCategory } from './categories.api';
import type { Category, CategoriesQuery } from './categories.api';

const PAGE_SIZE = 10;

export function CategoriesPanel() {
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as CategoriesQuery['status'],
  });

  const [editing, setEditing] = useState<Category | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const query: CategoriesQuery = {
    search: debouncedSearch,
    status: filters.status,
    page,
    pageSize: PAGE_SIZE,
  };

  const categories = useQuery({
    queryKey: categoriesQueryKey(query),
    queryFn: ({ signal }) => fetchCategories(query, signal),
    placeholderData: keepPreviousData,
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  const columns: Column<Category>[] = [
    {
      key: 'name',
      header: 'Category',
      render: (row) => (
        <>
          <span className="block font-medium">{row.name}</span>
          {row.description && <span className="block text-xs text-muted-foreground">{row.description}</span>}
        </>
      ),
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
        title="Product categories"
        description="Every product belongs to a category. Deactivating one keeps existing products unchanged."
        actions={
          <Button size="sm" onClick={openCreate}>
            <Plus aria-hidden className="h-4 w-4" />
            Add category
          </Button>
        }
      />

      <ListToolbar
        search={search}
        onSearchChange={setSearch}
        searchLabel="Search categories"
        placeholder="Search categories…"
      >
        <FilterSelect
          label="Filter by status"
          value={filters.status}
          onChange={(event) => setFilter('status', event.target.value as CategoriesQuery['status'])}
        >
          <option value="all">All statuses</option>
          <option value="active">Active only</option>
          <option value="inactive">Inactive only</option>
        </FilterSelect>
      </ListToolbar>

      <DataTable
        columns={columns}
        rows={categories.data?.data}
        rowKey={(row) => row.id}
        isPending={categories.isPending}
        isError={categories.isError}
        error={categories.error}
        onRetry={() => void categories.refetch()}
        loadingLabel="Loading categories…"
        skeletonRows={6}
        stickyHeader
        scrollLabel="Categories, scrollable"
        unit="categories"
        meta={categories.data?.meta}
        onPageChange={setPage}
        empty={{
          title: isFiltered ? 'No matching categories' : 'No categories yet',
          description: isFiltered
            ? 'Try a different search term or filter.'
            : 'Add at least one category — a product cannot be created without one.',
          action: isFiltered ? undefined : (
            <Button size="sm" onClick={openCreate}>
              <Plus aria-hidden className="h-4 w-4" />
              Add category
            </Button>
          ),
        }}
      />

      {/* Mounted only while open, so each session starts from clean state.
          Resetting it afterwards in an effect writes state after a render has
          already committed, which is what the React Compiler lint rules flag. */}
      {dialogOpen && <CategoryFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} category={editing} />}
    </Card>
  );
}

const formSchema = z.object({
  name: requiredText('Category name', { min: 2, max: 80 }),
  description: optionalTextInput('Description', 500),
  active: z.boolean(),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['name', 'description', 'active'] as const;

function CategoryFormDialog({
  open,
  onClose,
  category,
}: {
  open: boolean;
  onClose: () => void;
  category: Category | null;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { name: '', description: '', active: true },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      category
        ? {
            name: category.name,
            description: category.description ?? '',
            active: category.active,
          }
        : { name: '', description: '', active: true },
    );
  }, [open, category, reset]);

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      category
        ? updateCategory(category.id, {
            ...(values.name === category.name ? {} : { name: values.name }),
            ...(blankToNull(values.description) === category.description
              ? {}
              : { description: blankToNull(values.description) }),
            ...(values.active === category.active ? {} : { active: values.active }),
          })
        : createCategory({
            name: values.name,
            description: blankToNull(values.description),
            active: values.active,
          }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['categories'] });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={category ? `Edit ${category.name}` : 'Add category'}
      description={
        category && category.productCount > 0
          ? `${category.productCount} product(s) use this category. Deactivating it leaves them unchanged but stops new assignments.`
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
          <Input {...controlProps} autoComplete="off" placeholder="Grains" {...form.register('name')} />
        )}
      </Field>

      <Field label="Description" error={form.formState.errors.description?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('description')} />}
      </Field>

      <ActiveToggle register={form.register('active')} hint="Inactive categories cannot be assigned to new products." />
    </FormDialog>
  );
}
