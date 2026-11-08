import { useCallback, useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { z } from 'zod';
import { FormDialog } from '@/components/ui/form-dialog';
import { Callout } from '@/components/ui/callout';
import { Field, Input, Textarea } from '@/components/ui/field';
import { blankToNull, moneyInput, optionalTextInput, requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatMoney } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { PaymentMethodSelect } from '@/features/payment-methods/payment-method-select';
import { BankAccountSelect } from '@/features/bank-accounts/bank-account-select';
import { useBankAccountPicker } from '@/features/bank-accounts/use-bank-account-picker';
import { refreshBankAccountsAfterRefusal } from '@/features/bank-accounts/use-bank-accounts';
import { bankAccountActivityQueryKey } from '@/features/bank-accounts/bank-accounts.api';
import { ledgerQueryKey, recordPayment } from './payments.api';
import type { OutstandingRow, PartyType } from './payments.api';

/**
 * Receive a customer payment, or pay a supplier.
 *
 * The dialog shows what is currently outstanding and what the payment will leave
 * behind, including when it creates an advance — the stated project policy is
 * that a payment larger than the balance is accepted rather than refused.
 */
const paymentFormSchema = z.object({
  amount: moneyInput('Amount', { required: true }),
  paymentMethod: requiredText('Payment method', { min: 2, max: 30 }),
  /** Blank means no account: cash, or a shop that has none. */
  bankAccountId: z.string(),
  reference: optionalTextInput('Reference', 100),
  notes: optionalTextInput('Notes', 500),
});

type PaymentFormValues = z.infer<typeof paymentFormSchema>;

const FIELDS = ['amount', 'paymentMethod', 'bankAccountId', 'reference', 'notes'] as const;

export function PaymentDialog({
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

  /** One idempotency key per opening, so a double submit cannot pay twice. */
  const [clientRequestId, setClientRequestId] = useState(() => crypto.randomUUID());

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const form = useForm<PaymentFormValues>({
    resolver: zodResolver(paymentFormSchema),
    defaultValues: { amount: '', paymentMethod: '', bankAccountId: '', reference: '', notes: '' },
  });

  const { reset, setValue, control } = form;
  useEffect(() => {
    if (!open) return;
    setFormError(null);
    setClientRequestId(crypto.randomUUID());
    reset({
      amount: '',
      // Blank: the dropdown starts on the business default, or Cash.
      paymentMethod: '',
      // Blank: the picker, if it applies, starts on the default account.
      bankAccountId: '',
      reference: '',
      notes: '',
    });
  }, [open, business.data?.defaultPaymentMethod, reset]);

  const method = useWatch({ control, name: 'paymentMethod' });
  const bankAccountId = useWatch({ control, name: 'bankAccountId' });
  const clearBankAccount = useCallback(
    () => setValue('bankAccountId', '', { shouldDirty: true }),
    [setValue],
  );
  const asksForAccount = useBankAccountPicker({ method, bankAccountId, onClear: clearBankAccount });

  const applyServerErrors = useServerErrors<PaymentFormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: PaymentFormValues) =>
      recordPayment({
        partyType,
        ...(isCustomer ? { customerId: party?.partyId } : { supplierId: party?.partyId }),
        amount: values.amount.trim(),
        paymentMethod: values.paymentMethod.trim(),
        // Only while the picker is on screen to show it: a value the user cannot see
        // could be refused, and they could not fix it.
        ...(asksForAccount && values.bankAccountId !== '' ? { bankAccountId: values.bankAccountId } : {}),
        reference: blankToNull(values.reference),
        notes: blankToNull(values.notes),
        clientRequestId,
      }),
    onSuccess: async () => {
      // A payment changes the outstanding list, the party's ledger and the
      // payment log, so all three are refetched rather than left stale. It also
      // moves what a customer owes or a supplier is owed, which the totals bands
      // on the Customers and Suppliers screens add up.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['credits'] }),
        queryClient.invalidateQueries({ queryKey: ['payments'] }),
        // ...and the totals per bank account, when the money went through one.
        queryClient.invalidateQueries({ queryKey: bankAccountActivityQueryKey }),
        queryClient.invalidateQueries({ queryKey: ['invoices', 'credit'] }),
        queryClient.invalidateQueries({ queryKey: ['customers'] }),
        queryClient.invalidateQueries({ queryKey: ['suppliers'] }),
      ]);
      if (party)
        queryClient.removeQueries({
          queryKey: ledgerQueryKey(partyType, party.partyId, 1),
        });
      onClose();
    },
    onError: (error) => {
      // An account the server calls closed is dropped from the picker, not offered again.
      refreshBankAccountsAfterRefusal(queryClient, error);
      setFormError(applyServerErrors(error));
    },
  });

  const balance = Number(party?.balance ?? '0');
  const entered = Number(form.watch('amount') || '0');
  const remaining = Number.isFinite(entered) ? balance - entered : balance;

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={isCustomer ? `Receive payment from ${party?.name ?? ''}` : `Pay ${party?.name ?? ''}`}
      description={
        isCustomer
          ? 'Recorded as a payment and a ledger entry together, reducing what the customer owes.'
          : 'Recorded as a payment and a ledger entry together, reducing what you owe the supplier.'
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={isCustomer ? 'Receive payment' : 'Record payment'}
      pendingLabel="Recording…"
      isPending={mutation.isPending}
      formError={formError}
    >
      {/* Kept as nested spans rather than a <dl>: the payments test reads the
          projected balance via `getByText('After this payment').closest('span')`
          and then its parent, so the label and its figure must stay siblings
          inside one span. */}
      <div className="grid grid-cols-1 gap-1 rounded-md border border-line bg-surface-sunken p-4 text-body-sm md:col-span-2">
        <span className="flex justify-between gap-4">
          <span className="text-ink-muted">{isCustomer ? 'Currently owes' : 'Currently owed'}</span>
          <span className="tabular font-semibold text-ink">{formatMoney(party?.balance ?? '0', currency)}</span>
        </span>
        <span className="flex justify-between gap-4">
          <span className="text-ink-muted">After this payment</span>
          <span className="tabular font-semibold text-ink">{formatMoney(String(remaining), currency)}</span>
        </span>
      </div>

      <Field label="Amount" required error={form.formState.errors.amount?.message}>
        {(controlProps) => (
          <Input {...controlProps} inputMode="decimal" placeholder="0.00" autoFocus {...form.register('amount')} />
        )}
      </Field>

      <Field
        label="Payment method"
        required
        description="How this was settled. Methods are managed in Settings."
        error={form.formState.errors.paymentMethod?.message}
      >
        {(controlProps) => (
          <PaymentMethodSelect
            {...controlProps}
            value={form.watch('paymentMethod')}
            onChange={(next) => form.setValue('paymentMethod', next, { shouldDirty: true, shouldValidate: true })}
          />
        )}
      </Field>

      {/* Only for money that did not go through the drawer, and only when the shop has
          an account to name. Left out whole, label and all, when it does not apply. */}
      {asksForAccount && (
        <Field
          label="Bank account"
          description={isCustomer ? 'The account the money went into.' : 'The account the money was paid from.'}
          error={form.formState.errors.bankAccountId?.message}
          span="full"
        >
          {(controlProps) => (
            <BankAccountSelect
              {...controlProps}
              methodName={method}
              value={bankAccountId}
              onChange={(id) => setValue('bankAccountId', id, { shouldDirty: true, shouldValidate: true })}
            />
          )}
        </Field>
      )}

      <Field
        label="Reference"
        description="Cheque number, transfer reference, receipt number."
        error={form.formState.errors.reference?.message}
        className="md:col-span-2"
      >
        {(controlProps) => <Input {...controlProps} {...form.register('reference')} />}
      </Field>

      <Field label="Notes" error={form.formState.errors.notes?.message} span="full">
        {(controlProps) => <Textarea {...controlProps} rows={2} {...form.register('notes')} />}
      </Field>

      {/* Accepted by policy, but the operator is told what they are creating. */}
      {remaining < 0 && (
        <Callout tone="warning" className="md:col-span-2">
          This is more than the outstanding balance and will leave an advance of{' '}
          {formatMoney(String(Math.abs(remaining)), currency)}.
        </Callout>
      )}
    </FormDialog>
  );
}
