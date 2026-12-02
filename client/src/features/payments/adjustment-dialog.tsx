import { useEffect, useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { z } from 'zod';
import { FormDialog } from '@/components/ui/form-dialog';
import { Field, Input, Select, Textarea } from '@/components/ui/field';
import { blankToNull, moneyInput, optionalTextInput, requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { customerQueriesExceptPicker } from '@/features/invoices/customer-options';
import { createAdjustment } from './payments.api';
import type { OutstandingRow, PartyType } from './payments.api';

/**
 * A manual ledger correction.
 *
 * For suppliers this is also how a bill is recorded: the approved plan excludes
 * a purchase module and forbids fabricating purchase documents, so goods
 * received on credit are entered as an explicit, explained adjustment rather
 * than as an invented purchase invoice.
 */
const adjustmentFormSchema = z.object({
  direction: z.enum(['increase', 'decrease']),
  amount: moneyInput('Amount', { required: true }),
  reason: requiredText('Reason', { min: 3, max: 500 }),
  notes: optionalTextInput('Notes', 500),
});

type AdjustmentFormValues = z.infer<typeof adjustmentFormSchema>;

const FIELDS = ['direction', 'amount', 'reason', 'notes'] as const;

export function AdjustmentDialog({
  open,
  onClose,
  partyType,
  party,
}: {
  open: boolean;
  onClose: () => void;
  partyType: PartyType;
  party: OutstandingRow | null;
}) {
  const isCustomer = partyType === 'CUSTOMER';
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<AdjustmentFormValues>({
    resolver: zodResolver(adjustmentFormSchema),
    defaultValues: { direction: 'increase', amount: '', reason: '', notes: '' },
  });

  const { reset } = form;
  useEffect(() => {
    if (!open) return;
    reset({ direction: 'increase', amount: '', reason: '', notes: '' });
  }, [open, reset]);

  const applyServerErrors = useServerErrors<AdjustmentFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: AdjustmentFormValues) =>
      createAdjustment(partyType, party?.partyId as string, {
        direction: values.direction,
        amount: values.amount.trim(),
        reason: values.reason.trim(),
        notes: blankToNull(values.notes),
      }),
    onSuccess: async () => {
      // An adjustment moves a balance, and the Customers and Suppliers screens add
      // those balances up.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['credits'] }),
        queryClient.invalidateQueries(customerQueriesExceptPicker),
        queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
      ]);
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={`Adjust balance — ${party?.name ?? ''}`}
      description={
        isCustomer
          ? 'For corrections a payment cannot express: a write-off, a goodwill credit, a delivery charge.'
          : 'Use an increase to record goods received on credit, and a decrease for a return or correction.'
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel="Record adjustment"
      pendingLabel="Recording…"
      isPending={mutation.isPending}
      formError={formError}
    >
      <Field label="Direction" required error={form.formState.errors.direction?.message}>
        {(controlProps) => (
          <Select {...controlProps} {...form.register('direction')}>
            <option value="increase">
              {isCustomer ? 'Increase — the customer owes more' : 'Increase — you owe the supplier more'}
            </option>
            <option value="decrease">
              {isCustomer ? 'Decrease — the customer owes less' : 'Decrease — you owe the supplier less'}
            </option>
          </Select>
        )}
      </Field>

      <Field label="Amount" required error={form.formState.errors.amount?.message}>
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0.00" {...form.register('amount')} />
        )}
      </Field>

      <Field
        label="Reason"
        required
        description="Written onto the ledger entry, so the balance always explains itself."
        error={form.formState.errors.reason?.message}
        className="md:col-span-2"
      >
        {(controlProps) => (
          <Input
            {...controlProps}
            placeholder={isCustomer ? 'Goodwill write-off' : 'Goods received on credit, delivery note 8841'}
            {...form.register('reason')}
          />
        )}
      </Field>

      <Field label="Notes" error={form.formState.errors.notes?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
      </Field>
    </FormDialog>
  );
}
