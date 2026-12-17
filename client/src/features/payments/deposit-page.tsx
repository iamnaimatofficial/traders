import { useCallback, useMemo, useRef, useState } from 'react';
import { useFieldArray, useForm, useWatch } from 'react-hook-form';
import type { FieldErrors, UseFormRegister } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Trash2 } from 'lucide-react';
import { z } from 'zod';
import { PageHeading } from '@/components/app-shell';
import { Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button, ButtonLink } from '@/components/ui/button';
import { Combobox } from '@/components/ui/combobox';
import type { ComboboxOption } from '@/components/ui/combobox';
import { Field, FormAlert, Input, Select } from '@/components/ui/field';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { toast } from '@/lib/toast';
import { ApiError } from '@/lib/api';
import { blankToNull, moneyInput, optionalTextInput, requiredText } from '@/lib/form-schema';
import { useServerErrors } from '@/lib/use-server-errors';
import { formatMoney } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { PaymentMethodSelect } from '@/features/payment-methods/payment-method-select';
import { BankAccountSelect } from '@/features/bank-accounts/bank-account-select';
import { useBankAccountPicker } from '@/features/bank-accounts/use-bank-account-picker';
import { refreshBankAccountsAfterRefusal } from '@/features/bank-accounts/use-bank-accounts';
import { bankAccountActivityQueryKey } from '@/features/bank-accounts/bank-accounts.api';
import {
  activeCustomerOptionsQueryKey,
  customerQueriesExceptPicker,
  fetchActiveCustomerOptions,
} from '@/features/invoices/customer-options';
import type { CustomerOption } from '@/features/invoices/customer-options';
import {
  DEPOSIT_MAX_ROWS,
  createDeposit,
  fetchLedger,
  fetchPaymentReceivers,
  ledgerQueryKey,
  paymentReceiversQueryKey,
} from './payments.api';
import type { DepositResult } from './payments.api';

/**
 * Deposit: receive payments from many customers at once.
 *
 * A booker handing in what a round collected, a day's receipts entered in one sitting:
 * one row for each customer, recorded together. What the rows have in common (how it was
 * paid, the bank account it went into, the booker who collected it) is said once at the
 * top, as it is on the single Receive payment box, and each row is a customer, an amount
 * and, if there is one, a reference.
 *
 * Nothing here works out a balance: "Owes now" is read from the customer's ledger, the
 * totals are for the person's reassurance, and the figures in the summary after saving are
 * the server's. The deposit is all or nothing, and carries a batch id made when the page
 * opened, so pressing the button twice records it once.
 *
 * "Handed in" is the cash the person was given. It is only ever compared with the rows to
 * show how far apart they are; it is never sent and never stops a save.
 */

const rowSchema = z.object({
  customerId: z.string().min(1, 'Choose a customer.'),
  amount: moneyInput('Amount', { required: true }).refine(
    (value) => value === '' || Number(value) > 0,
    'Amount must be greater than zero.',
  ),
  reference: optionalTextInput('Reference', 100),
});

const formSchema = z.object({
  paymentMethod: requiredText('Payment method', { min: 2, max: 30 }),
  /** Blank means no account: cash, or a shop that has none. */
  bankAccountId: z.string(),
  /** Blank means nobody: the money was paid at the shop. */
  receivedById: z.string(),
  handedIn: moneyInput('Handed in'),
  rows: z
    .array(rowSchema)
    .min(1, 'Add at least one customer.')
    .max(DEPOSIT_MAX_ROWS, `A deposit may hold at most ${DEPOSIT_MAX_ROWS} customers.`),
});

type FormValues = z.infer<typeof formSchema>;

const FIELDS = ['paymentMethod', 'bankAccountId', 'receivedById', 'rows'] as const;

const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString()} ${count === 1 ? one : many}`;

/** Whole currency units to the paisa, for display: the server's arithmetic is what is recorded. */
const toMoney = (value: number) => String(Math.round(value * 100) / 100);

export function DepositPage() {
  const queryClient = useQueryClient();
  const [batchId, setBatchId] = useState(() => crypto.randomUUID());
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<DepositResult | null>(null);
  const addBoxRef = useRef<HTMLDivElement>(null);

  const customers = useQuery({
    queryKey: activeCustomerOptionsQueryKey,
    queryFn: ({ signal }) => fetchActiveCustomerOptions(signal),
    staleTime: 60_000,
  });
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  // Who can have collected the money. No customer is named, so nobody is suggested.
  const receivers = useQuery({
    queryKey: paymentReceiversQueryKey(''),
    queryFn: ({ signal }) => fetchPaymentReceivers('', signal),
    staleTime: 60_000,
  });

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: { paymentMethod: '', bankAccountId: '', receivedById: '', handedIn: '', rows: [] },
  });
  const { control, setValue, getValues } = form;
  const { fields, append, remove } = useFieldArray({ control, name: 'rows' });
  const rows = useWatch({ control, name: 'rows' });
  const method = useWatch({ control, name: 'paymentMethod' });
  const bankAccountId = useWatch({ control, name: 'bankAccountId' });
  const handedIn = useWatch({ control, name: 'handedIn' });

  const clearBankAccount = useCallback(() => setValue('bankAccountId', '', { shouldDirty: true }), [setValue]);
  const asksForAccount = useBankAccountPicker({ method, bankAccountId, onClear: clearBankAccount });

  const customerById = useMemo(
    () => new Map((customers.data ?? []).map((customer) => [customer.id, customer])),
    [customers.data],
  );

  /** Everyone not yet in the deposit: a customer is on one row, so the box stops offering them. */
  const addOptions = useMemo<ComboboxOption[]>(() => {
    const added = new Set((rows ?? []).map((row) => row.customerId));
    return (customers.data ?? [])
      .filter((customer) => !added.has(customer.id))
      .map((customer) => ({
        value: customer.id,
        label: customer.name,
        description: [customer.address, customer.phone].filter(Boolean).join(' · ') || undefined,
        keywords: [customer.phone ?? '', customer.address ?? ''].join(' '),
      }));
  }, [customers.data, rows]);

  const addCustomer = (customerId: string) => {
    const current = getValues('rows');
    if (current.some((row) => row.customerId === customerId)) return;
    if (current.length >= DEPOSIT_MAX_ROWS) {
      setFormError(`A deposit may hold at most ${DEPOSIT_MAX_ROWS} customers. Record the rest as a second deposit.`);
      return;
    }
    setFormError(null);
    // The cursor goes to the new row's amount: pick a customer, type what they gave.
    append({ customerId, amount: '', reference: '' }, { shouldFocus: true, focusName: `rows.${current.length}.amount` });
  };

  /** Back to the search box, so the next customer can be picked without the mouse. */
  const focusAddBox = () => addBoxRef.current?.querySelector('input')?.focus();

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const mutation = useMutation({
    mutationFn: (values: FormValues) =>
      createDeposit({
        batchId,
        paymentMethod: values.paymentMethod.trim(),
        // Only while the picker is on screen to show it: a value the person cannot see
        // could be refused, and they could not fix it.
        ...(asksForAccount && values.bankAccountId !== '' ? { bankAccountId: values.bankAccountId } : {}),
        ...(values.receivedById !== '' ? { receivedById: values.receivedById } : {}),
        rows: values.rows.map((row) => ({
          customerId: row.customerId,
          amount: row.amount.trim(),
          reference: blankToNull(row.reference),
        })),
      }),
    onSuccess: (outcome) => {
      setResult(outcome);
      setFormError(null);
      toast({
        tone: 'success',
        title: outcome.replayed ? 'Already recorded' : `Deposit recorded for ${plural(outcome.count, 'customer')}`,
        description: outcome.replayed ? 'This deposit was recorded before, so nothing was added again.' : undefined,
      });
      // Receiving money changes what each customer owes, the payment log and any bank
      // account it went through. The page does not wait for them: the deposit is already
      // recorded, and the lists behind it catch up a moment later.
      void Promise.all([
        queryClient.invalidateQueries({ queryKey: ['credits'] }),
        queryClient.invalidateQueries({ queryKey: ['payments'] }),
        queryClient.invalidateQueries({ queryKey: bankAccountActivityQueryKey }),
        queryClient.invalidateQueries({ queryKey: ['invoices', 'credit'] }),
        queryClient.invalidateQueries(customerQueriesExceptPicker),
      ]);
    },
    onError: (error) => {
      // An account the server calls closed is dropped from the picker, not offered again.
      refreshBankAccountsAfterRefusal(queryClient, error);
      // The server names every row that is wrong; the banner says how many, the rows say which.
      setFormError(applyServerErrors(error) ?? (error instanceof ApiError ? error.message : null));
    },
  });

  const startAgain = () => {
    form.reset({ paymentMethod: '', bankAccountId: '', receivedById: '', handedIn: '', rows: [] });
    setResult(null);
    setFormError(null);
    setBatchId(crypto.randomUUID());
  };

  const total = (rows ?? []).reduce((sum, row) => {
    const amount = Number(row.amount);
    return Number.isFinite(amount) && amount > 0 ? sum + amount : sum;
  }, 0);
  const handed = handedIn.trim() === '' ? null : Number(handedIn);
  const difference = handed !== null && Number.isFinite(handed) ? Math.round((handed - total) * 100) / 100 : null;

  if (customers.isPending) return <LoadingState label="Loading customers…" />;
  if (customers.isError) return <ErrorState message={customers.error.message} onRetry={() => void customers.refetch()} />;

  if (result) {
    return (
      <>
        <PageHeading title="Deposit" description="Receive payments from many customers." />
        <ResultView result={result} currency={currency} onAgain={startAgain} />
      </>
    );
  }

  const noCustomers = customers.data.length === 0;
  const rowsError = form.formState.errors.rows?.message ?? form.formState.errors.rows?.root?.message;

  return (
    <>
      <PageHeading
        title="Deposit"
        description="Receive payments from many customers. Every row is recorded together, or none are."
        actions={
          <ButtonLink to="/payments" variant="secondary" size="sm">
            Back to payments
          </ButtonLink>
        }
      />

      {noCustomers && (
        <div className="mb-6">
          <FormAlert>There are no active customers. Add customers first, then receive their payments here.</FormAlert>
        </div>
      )}

      <form
        noValidate
        onSubmit={form.handleSubmit((values) => {
          setFormError(null);
          mutation.mutate(values);
        })}
        // A booker types an amount and presses Enter for the next customer: that must
        // never save the whole deposit. Enter on the button itself still presses it.
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || !(event.target instanceof HTMLInputElement)) return;
          event.preventDefault();
          if (event.target.closest('table')) focusAddBox();
        }}
        // The summary sits beside the rows only where there is room for both: the table needs
        // about 36rem, and on a laptop the sidebar has already taken a quarter of the width.
        className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,20rem)] xl:items-start"
      >
        <div className="grid grid-cols-1 gap-6">
          <Card>
            <CardBody className="grid grid-cols-1 gap-5 sm:grid-cols-2">
              <Field
                label="Payment method"
                required
                description="How it was paid. The same for every row."
                error={form.formState.errors.paymentMethod?.message}
              >
                {(controlProps) => (
                  <PaymentMethodSelect
                    {...controlProps}
                    value={method}
                    onChange={(next) => setValue('paymentMethod', next, { shouldDirty: true, shouldValidate: true })}
                  />
                )}
              </Field>

              {/* Only for money that did not go through the drawer, and only when the shop has
                  an account to name. Left out whole, label and all, when it does not apply. */}
              {asksForAccount && (
                <Field
                  label="Bank account"
                  description="The account the money went into."
                  error={form.formState.errors.bankAccountId?.message}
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
                label="Received by"
                description="The order booker who collected it. Their name goes on each WhatsApp receipt."
                error={form.formState.errors.receivedById?.message}
              >
                {(controlProps) => (
                  <Select {...controlProps} disabled={receivers.isPending} {...form.register('receivedById')}>
                    <option value="">Nobody, paid at the shop</option>
                    {(receivers.data?.bookers ?? []).map((booker) => (
                      <option key={booker.id} value={booker.id}>
                        {booker.name}
                      </option>
                    ))}
                  </Select>
                )}
              </Field>

              <Field
                label="Handed in"
                description="Optional. The cash you were given, to check the amounts against."
                error={form.formState.errors.handedIn?.message}
              >
                {(controlProps) => <Input {...controlProps} inputMode="decimal" placeholder="0.00" autoComplete="off" {...form.register('handedIn')} />}
              </Field>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Customers" description={`${plural(fields.length, 'customer')}. Search by name, phone or address.`} />
            <CardBody className="grid grid-cols-1 gap-4">
              <div ref={addBoxRef}>
                <Field label="Add a customer" labelHidden>
                  {(controlProps) => (
                    <Combobox
                      {...controlProps}
                      value=""
                      onChange={addCustomer}
                      options={addOptions}
                      disabled={noCustomers}
                      placeholder="Add a customer: search by name, phone or address…"
                      emptyMessage="No customer matches “{term}”."
                    />
                  )}
                </Field>
              </div>

              {typeof rowsError === 'string' && (
                <p role="alert" className="text-body-sm text-destructive">
                  {rowsError}
                </p>
              )}

              {fields.length === 0 ? (
                <p className="rounded-md border border-dashed border-line px-4 py-8 text-center text-body-sm text-ink-muted">
                  Nobody added yet. Search above for the first customer.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-md border border-line">
                  <table className="w-full min-w-[36rem] border-collapse text-left text-body-sm">
                    <caption className="sr-only">Customers in this deposit</caption>
                    <thead className="bg-surface-sunken text-caption uppercase tracking-wide text-ink-muted">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">
                          Customer
                        </th>
                        <th scope="col" className="w-28 px-3 py-2 text-right font-medium">
                          Owes now
                        </th>
                        <th scope="col" className="w-32 px-3 py-2 font-medium">
                          Amount
                        </th>
                        <th scope="col" className="w-36 px-3 py-2 font-medium">
                          Reference
                        </th>
                        <th scope="col" className="w-10 px-2 py-2">
                          <span className="sr-only">Remove</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {fields.map((field, index) => (
                        <DepositRow
                          key={field.id}
                          index={index}
                          customer={customerById.get(rows?.[index]?.customerId ?? field.customerId)}
                          customerId={rows?.[index]?.customerId ?? field.customerId}
                          amount={rows?.[index]?.amount ?? ''}
                          register={form.register}
                          errors={form.formState.errors.rows?.[index]}
                          currency={currency}
                          onRemove={() => remove(index)}
                        />
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </CardBody>
          </Card>
        </div>

        <Card className="xl:sticky xl:top-24">
          <CardHeader title="Deposit summary" description="Checked and totalled by the server when it is recorded." />
          <CardBody className="grid grid-cols-1 gap-3 text-body-sm">
            <div className="flex justify-between gap-4">
              <span className="text-ink-muted">Customers</span>
              <span className="tabular font-medium">{fields.length}</span>
            </div>
            <div className="flex justify-between gap-4 border-t border-line pt-3">
              <span className="font-semibold">Total received</span>
              <span className="tabular font-semibold">{formatMoney(toMoney(total), currency)}</span>
            </div>

            {difference !== null && (
              <p className={difference === 0 ? 'text-success' : 'text-warning'}>
                {difference === 0
                  ? 'Matches what was handed in.'
                  : difference > 0
                    ? `${formatMoney(toMoney(difference), currency)} short of what was handed in.`
                    : `${formatMoney(toMoney(-difference), currency)} more than was handed in.`}
              </p>
            )}

            {formError && <FormAlert>{formError}</FormAlert>}

            <Button type="submit" className="w-full" loading={mutation.isPending} disabled={noCustomers || fields.length === 0 || mutation.isPending}>
              {mutation.isPending
                ? 'Recording…'
                : fields.length === 0
                  ? 'Record deposit'
                  : `Record deposit for ${plural(fields.length, 'customer')}`}
            </Button>
            <ButtonLink to="/payments" variant="secondary" className="w-full">
              Cancel
            </ButtonLink>
          </CardBody>
        </Card>
      </form>
    </>
  );
}

/**
 * One customer: what they owe now (read from their ledger, so a warning can say when the
 * amount is more than that), the amount, and a reference for this customer's money.
 */
function DepositRow({
  index,
  customer,
  customerId,
  amount,
  register,
  errors,
  currency,
  onRemove,
}: {
  index: number;
  customer: CustomerOption | undefined;
  customerId: string;
  amount: string;
  register: UseFormRegister<FormValues>;
  errors: FieldErrors<FormValues['rows'][number]> | undefined;
  currency: string;
  onRemove: () => void;
}) {
  const ledger = useQuery({
    queryKey: ledgerQueryKey('CUSTOMER', customerId, 1),
    queryFn: ({ signal }) => fetchLedger('CUSTOMER', customerId, 1, signal),
    staleTime: 30_000,
  });
  const owed = ledger.data ? Number(ledger.data.balance) : null;
  const entered = Number(amount);
  const advance = owed !== null && Number.isFinite(entered) && entered > owed ? entered - owed : 0;
  const name = customer?.name ?? 'Unknown customer';
  const detail = [customer?.address, customer?.phone].filter(Boolean).join(' · ');

  return (
    <tr className="border-t border-line align-top">
      <td className="px-3 py-2">
        <span className="block font-medium">{name}</span>
        {detail && <span className="block text-caption text-ink-muted">{detail}</span>}
        {errors?.customerId?.message && <span className="mt-1 block text-caption text-destructive">{errors.customerId.message}</span>}
      </td>
      <td className="tabular px-3 py-2 text-right">
        <span className="inline-block py-2">
          {owed === null
            ? ledger.isError
              ? '—'
              : '…'
            : owed > 0
              ? formatMoney(String(owed), currency)
              : owed < 0
                ? `Advance of ${formatMoney(String(-owed), currency)}`
                : 'Nothing owed'}
        </span>
      </td>
      <td className="px-3 py-2">
        <Input
          aria-label={`Customer ${index + 1} amount`}
          aria-invalid={errors?.amount ? true : undefined}
          inputMode="decimal"
          autoComplete="off"
          placeholder="0.00"
          className="h-9 px-2 text-right text-body-sm"
          {...register(`rows.${index}.amount`)}
        />
        {errors?.amount?.message && <span className="mt-1 block text-caption text-destructive">{errors.amount.message}</span>}
        {advance > 0 && !errors?.amount && (
          <span className="mt-1 block text-caption text-warning">
            Leaves an advance of {formatMoney(String(Math.round(advance * 100) / 100), currency)}.
          </span>
        )}
      </td>
      <td className="px-3 py-2">
        <Input
          aria-label={`Customer ${index + 1} reference`}
          aria-invalid={errors?.reference ? true : undefined}
          autoComplete="off"
          className="h-9 px-2 text-body-sm"
          {...register(`rows.${index}.reference`)}
        />
        {errors?.reference?.message && <span className="mt-1 block text-caption text-destructive">{errors.reference.message}</span>}
      </td>
      <td className="px-3 py-2 text-right">
        <Button type="button" size="sm" variant="ghost" className="h-9 w-9 px-0" aria-label={`Remove ${name}`} onClick={onRemove}>
          <Trash2 aria-hidden className="h-4 w-4" />
        </Button>
      </td>
    </tr>
  );
}

function ResultView({ result, currency, onAgain }: { result: DepositResult; currency: string; onAgain: () => void }) {
  return (
    <div className="grid grid-cols-1 gap-6">
      <Card>
        <CardBody className="grid grid-cols-1 gap-3 text-center">
          <CheckCircle2 aria-hidden className="mx-auto h-10 w-10 text-success" />
          <h2 className="text-heading-sm font-semibold">
            {result.replayed ? 'This deposit was already recorded' : `Deposit recorded for ${plural(result.count, 'customer')}`}
          </h2>
          <p className="text-body text-ink-muted">
            {result.replayed
              ? 'Nothing was added again. Balances are as they stand now.'
              : `${formatMoney(result.total, currency)} received.`}
          </p>
          <div className="flex flex-wrap justify-center gap-2 pt-1">
            <Button type="button" variant="secondary" size="sm" onClick={onAgain}>
              Record another deposit
            </Button>
            <ButtonLink to="/payments" size="sm">
              Back to payments
            </ButtonLink>
          </div>
        </CardBody>
      </Card>

      <Card>
        <CardHeader title="What was recorded" />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] border-collapse text-left text-body-sm">
            <caption className="sr-only">Payments recorded, by customer</caption>
            <thead className="bg-surface-sunken text-caption uppercase tracking-wide text-ink-muted">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Customer
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Received
                </th>
                <th scope="col" className="px-4 py-2 text-right font-medium">
                  Now owes
                </th>
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row) => {
                const after = Number(row.balanceAfter);
                return (
                  <tr key={`${row.index}-${row.paymentId}`} className="border-t border-line">
                    <th scope="row" className="px-4 py-2 font-medium">
                      {row.customerName}
                    </th>
                    <td className="tabular px-4 py-2 text-right">
                      {formatMoney(row.amount, currency)}
                      {row.reference && <span className="block text-caption text-ink-muted">{row.reference}</span>}
                    </td>
                    <td className="tabular px-4 py-2 text-right">
                      {after > 0
                        ? formatMoney(row.balanceAfter, currency)
                        : after < 0
                          ? `Advance of ${formatMoney(String(-after), currency)}`
                          : 'Settled'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Card>
    </div>
  );
}
