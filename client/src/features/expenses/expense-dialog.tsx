import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { FormDialog } from '@/components/ui/form-dialog';
import { DatePicker } from '@/components/ui/date-picker';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { blankToNull, moneyInput, optionalTextInput, requiredSelect } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { PaymentMethodSelect } from '@/features/payment-methods/payment-method-select';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import {
  activeExpenseCategoriesQueryKey,
  createExpense,
  fetchActiveExpenseCategories,
  updateExpense,
} from './expenses.api';
import type { Expense } from './expenses.api';

/**
 * Record or correct an expense.
 *
 * An expense refers to nothing and nothing refers to it, so unlike a payment it
 * is edited in place rather than reversed — there is no second record that
 * would have to be kept in step.
 */
const expenseFormSchema = z.object({
  categoryId: requiredSelect('expense category'),
  amount: moneyInput('Amount', { required: true }).refine((value) => Number(value) > 0, 'Amount must be greater than zero.'),
  date: z.string().min(1, 'Date is required.'),
  paymentMethod: z
    .string()
    .trim()
    .min(2, 'Payment method must be at least 2 characters.')
    .max(30, 'Payment method must be 30 characters or fewer.'),
  reference: optionalTextInput('Reference', 100),
  notes: optionalTextInput('Notes', 500),
});

type ExpenseFormValues = z.infer<typeof expenseFormSchema>;

const FIELDS = ['categoryId', 'amount', 'date', 'paymentMethod', 'reference', 'notes'] as const;

/** Today as `YYYY-MM-DD`, for the field's default and its `max`. */
function todayLocal(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * A date field holds a calendar day; the column holds an instant.
 *
 * Noon local is used rather than midnight so the instant lands inside the
 * intended day whatever the zone's offset — midnight UTC is the previous
 * evening anywhere west of Greenwich. If noon today has not happened yet the
 * current moment is sent instead, because the server refuses a future date.
 */
function instantFor(day: string): string {
  const [year, month, date] = day.split('-').map(Number) as [number, number, number];
  const noon = new Date(year, month - 1, date, 12, 0, 0, 0);
  const now = new Date();
  return (noon > now ? now : noon).toISOString();
}

export function ExpenseDialog({
  open,
  onClose,
  expense,
}: {
  open: boolean;
  onClose: () => void;
  /** `null` records a new expense; a row edits it. */
  expense: Expense | null;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const categories = useQuery({
    queryKey: activeExpenseCategoriesQueryKey,
    queryFn: ({ signal }) => fetchActiveExpenseCategories(signal),
    staleTime: 5 * 60_000,
    enabled: open,
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });

  const form = useForm<ExpenseFormValues>({
    resolver: zodResolver(expenseFormSchema),
    defaultValues: { categoryId: '', amount: '', date: todayLocal(), paymentMethod: '', reference: '', notes: '' },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset(
      expense
        ? {
            categoryId: expense.categoryId,
            amount: expense.amount,
            date: expense.date.slice(0, 10),
            paymentMethod: expense.paymentMethod,
            reference: expense.reference ?? '',
            notes: expense.notes ?? '',
          }
        : {
            categoryId: '',
            amount: '',
            date: todayLocal(),
            // Blank: the dropdown starts on the business default, or Cash.
            paymentMethod: '',
            reference: '',
            notes: '',
          },
    );
  }, [open, expense, reset, business.data?.defaultPaymentMethod]);

  const applyServerErrors = useServerErrors<ExpenseFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: ExpenseFormValues) => {
      const payload = {
        categoryId: values.categoryId,
        amount: values.amount.trim(),
        date: instantFor(values.date),
        paymentMethod: values.paymentMethod.trim(),
        reference: blankToNull(values.reference),
        notes: blankToNull(values.notes),
      };
      return expense ? updateExpense(expense.id, payload) : createExpense(payload);
    },
    onSuccess: async () => {
      // The summary and the list both move, and so does the profit report.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['expenses'] }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  const options = categories.data ?? [];
  const noCategories = categories.isSuccess && options.length === 0;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={expense ? 'Edit expense' : 'Record expense'}
      description={
        expense
          ? 'Corrections are made in place — an expense affects no ledger or stock.'
          : 'A running cost of the shop. It is subtracted from gross profit to give the net figure.'
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={expense ? 'Save changes' : 'Record expense'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={(expense !== null && !form.formState.isDirty) || noCategories}
      formError={
        noCategories
          ? 'No active expense categories exist. Add one under Settings → Reference data first.'
          : formError
      }
    >
      <Field label="Category" required error={form.formState.errors.categoryId?.message}>
        {(controlProps) => (
          <Select {...controlProps} disabled={categories.isPending} {...form.register('categoryId')}>
            <option value="">{categories.isPending ? 'Loading…' : 'Select a category'}</option>
            {options.map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
            {/* A deactivated heading stays selectable on an expense that has it. */}
            {expense && !options.some((category) => category.id === expense.categoryId) && (
              <option value={expense.categoryId}>{expense.categoryName} (inactive)</option>
            )}
          </Select>
        )}
      </Field>

      <Field label="Amount" required error={form.formState.errors.amount?.message}>
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('amount')} />
        )}
      </Field>

      <Field
        label="Date"
        required
        description="The day the money went out. Backdating is allowed."
        error={form.formState.errors.date?.message}
      >
        {(controlProps) => (
          <Controller
            control={form.control}
            name="date"
            render={({ field }) => (
              <DatePicker
                {...controlProps}
                ref={field.ref}
                name={field.name}
                value={field.value ?? ''}
                onChange={field.onChange}
                onBlur={field.onBlur}
                max={todayLocal()}
              />
            )}
          />
        )}
      </Field>

      <Field label="Paid by" required error={form.formState.errors.paymentMethod?.message}>
        {(controlProps) => (
          <PaymentMethodSelect
            {...controlProps}
            value={form.watch('paymentMethod')}
            onChange={(method) => form.setValue('paymentMethod', method, { shouldDirty: true, shouldValidate: true })}
          />
        )}
      </Field>

      <Field
        label="Reference"
        description="Bill or receipt number. Optional."
        error={form.formState.errors.reference?.message}
      >
        {(controlProps) => <Input {...controlProps} autoComplete="off" {...form.register('reference')} />}
      </Field>

      <Field label="Notes" error={form.formState.errors.notes?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
      </Field>
    </FormDialog>
  );
}
