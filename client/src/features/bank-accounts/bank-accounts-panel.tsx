import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Landmark, Pencil, Plus } from 'lucide-react';
import { z } from 'zod';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/field';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { FormDialog } from '@/components/ui/form-dialog';
import { toast } from '@/lib/toast';
import { APP_NAME } from '@/lib/brand';
import { useServerErrors } from '@/lib/use-server-errors';
import { fetchPaymentMethods, paymentMethodsQueryKey } from '@/features/payment-methods/payment-methods.api';
import type { PaymentMethodsQuery } from '@/features/payment-methods/payment-methods.api';
import {
  bankAccountsQueryKey,
  createBankAccount,
  fetchBankAccounts,
  updateBankAccount,
} from './bank-accounts.api';
import type { BankAccount, BankAccountUpdate } from './bank-accounts.api';
import { formatIban, isValidIban, normaliseIban } from './iban';

/**
 * Every account, active or not. The payment forms ask for the active ones under
 * their own key; this one is under the same root, so a write here refreshes both.
 */
const allBankAccountsQueryKey = [...bankAccountsQueryKey, 'all'] as const;

const MUST_CHOOSE_DEFAULT_FIRST = 'Choose another default first.';

/**
 * The shop's bank accounts, in Settings.
 *
 * Unlike the neighbouring reference lists this one is not paged, searched or
 * filtered: a shop has a handful of accounts, the server returns them all with
 * the default first, and an inactive one has to stay in view so it can be brought
 * back.
 *
 * The panel is only worth mounting for someone who may change accounts, so
 * Settings renders it for `business.manage` and not otherwise.
 */
export function BankAccountsPanel() {
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<BankAccount | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const accounts = useQuery({
    queryKey: allBankAccountsQueryKey,
    queryFn: ({ signal }) => fetchBankAccounts({}, signal),
  });

  const openCreate = () => {
    setEditing(null);
    setDialogOpen(true);
  };

  /*
   * Make default, Deactivate and Reactivate share one mutation, so only one of
   * them is ever in flight and the buttons can all stand down while it is.
   */
  const rowAction = useMutation({
    mutationFn: ({ account, change }: { account: BankAccount; change: BankAccountUpdate; done: string }) =>
      updateBankAccount(account.id, change),
    onSuccess: (_saved, { done }) => toast({ tone: 'success', title: done }),
    // Not a form, so there is no field to put the reason beside. The server's
    // wording is the explanation: a stale list can still offer Deactivate on a
    // default that has since gained a rival, and it says so.
    onError: (error, { account }) =>
      toast({ tone: 'danger', title: `${account.bankName} was not changed`, description: error.message }),
    // Success or refusal, the list may have moved on without this screen knowing.
    onSettled: () => queryClient.invalidateQueries({ queryKey: bankAccountsQueryKey }),
  });

  const rows = accounts.data;
  const busy = rowAction.isPending;

  const columns: Column<BankAccount>[] = [
    {
      key: 'account',
      header: 'Account',
      render: (row) => (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{row.bankName}</span>
            {row.isDefault && <Badge tone="success">Default</Badge>}
            {!row.active && <Badge>Inactive</Badge>}
          </div>
          <div className="text-xs text-muted-foreground">{row.accountTitle}</div>
        </>
      ),
    },
    {
      key: 'method',
      header: 'Method',
      render: (row) =>
        row.paymentMethod ? (
          row.paymentMethod.name
        ) : (
          // Only an account from before accounts named a method, in a shop that had
          // no Bank method to give it. Editing it asks for one.
          <span className="text-muted-foreground">Not set</span>
        ),
    },
    {
      key: 'number',
      header: 'Number',
      render: (row) => (
        <>
          <div className="tabular">{row.accountNumber}</div>
          {row.iban && <div className="tabular text-xs text-muted-foreground">{formatIban(row.iban)}</div>}
        </>
      ),
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => {
        // The server refuses to deactivate the default while another account could
        // take over, so the button says why instead of failing after the click. A
        // default that is the only active account is let go: nothing to hand over to.
        const mustChooseDefaultFirst = row.isDefault && (rows ?? []).some((other) => other.id !== row.id && other.active);
        const hintId = `bank-account-${row.id}-hint`;

        return (
          <div className="flex flex-col items-end gap-1">
            <div className="flex flex-wrap justify-end gap-1">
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

              {/* An inactive account cannot be the default, so reactivating comes first. */}
              {!row.isDefault && row.active && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    rowAction.mutate({
                      account: row,
                      change: { isDefault: true },
                      done: `${row.bankName} is now the default`,
                    })
                  }
                >
                  Make default
                </Button>
              )}

              {row.active ? (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy || mustChooseDefaultFirst}
                  aria-describedby={mustChooseDefaultFirst ? hintId : undefined}
                  onClick={() =>
                    rowAction.mutate({
                      account: row,
                      change: { active: false },
                      done: `${row.bankName} deactivated`,
                    })
                  }
                >
                  Deactivate
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    rowAction.mutate({
                      account: row,
                      change: { active: true },
                      done: `${row.bankName} reactivated`,
                    })
                  }
                >
                  Reactivate
                </Button>
              )}
            </div>

            {/* Visible text rather than a tooltip: a disabled button takes no focus
                or hover, so a title on it would be seen by nobody. */}
            {mustChooseDefaultFirst && (
              <p id={hintId} className="text-xs text-muted-foreground">
                {MUST_CHOOSE_DEFAULT_FIRST}
              </p>
            )}
          </div>
        );
      },
    },
  ];

  const addButton = (
    <Button size="sm" onClick={openCreate}>
      <Plus aria-hidden className="h-4 w-4" />
      Add account
    </Button>
  );

  return (
    <Card>
      <CardHeader
        icon={Landmark}
        title="Bank accounts"
        description="Bank accounts and mobile wallets that non-cash payments go into and out of. A payment is offered the accounts its method reaches (JazzCash payments the JazzCash wallets), starting on the default."
        actions={addButton}
      />

      <DataTable
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        isPending={accounts.isPending}
        isError={accounts.isError}
        error={accounts.error}
        onRetry={() => void accounts.refetch()}
        loadingLabel="Loading bank accounts…"
        skeletonRows={3}
        stickyHeader
        scrollLabel="Bank accounts, scrollable"
        unit="bank accounts"
        empty={{
          title: 'No bank accounts yet',
          description: 'Add the accounts your customers pay into, so a bank payment can say where the money went.',
          action: addButton,
        }}
      />

      {dialogOpen && <BankAccountFormDialog open={dialogOpen} onClose={() => setDialogOpen(false)} account={editing} />}
    </Card>
  );
}

/** Every active method, so the non-cash ones can be offered; a shop has a handful. */
const ACTIVE_METHODS_QUERY: PaymentMethodsQuery = { search: '', status: 'active', page: 1, pageSize: 100 };

/**
 * Methods that say how money moved but not whose account it is, so they are no
 * name for one: an account reached by Bank is named after its bank, not "Bank".
 * Every other method (JazzCash, Easypaisa) names its own wallets.
 */
const GENERIC_METHOD_NAMES = new Set(['bank', 'other']);

interface MethodOption {
  id: string;
  name: string;
  /** Retired since this account was given it: shown, so the form says what it holds, but not offered. */
  retired: boolean;
}

/**
 * The methods an account may be reached by: the shop's active, non-cash ones.
 *
 * Cash is left out because money in the drawer is in no account. An account whose
 * method has since been retired keeps it on show, marked, so editing its other
 * details never changes how it is reached.
 */
function useAccountMethodOptions(current: BankAccount['paymentMethod'] | undefined) {
  const query = useQuery({
    queryKey: paymentMethodsQueryKey(ACTIVE_METHODS_QUERY),
    queryFn: ({ signal }) => fetchPaymentMethods(ACTIVE_METHODS_QUERY, signal),
  });

  const options = useMemo(() => {
    const offered: MethodOption[] = (query.data?.data ?? [])
      .filter((method) => !method.isCash)
      .map((method) => ({ id: method.id, name: method.name, retired: false }));
    if (query.isSuccess && current && !offered.some((method) => method.id === current.id)) {
      offered.push({ ...current, retired: true });
    }
    return offered;
  }, [query.data, query.isSuccess, current]);

  return { options, isPending: query.isPending, isError: query.isError };
}

const formSchema = z.object({
  paymentMethodId: z.string().min(1, 'Choose the payment method for this account.'),
  bankName: z
    .string()
    .trim()
    .min(1, 'Bank or wallet name is required.')
    .max(80, 'Bank or wallet name must be 80 characters or fewer.'),
  accountTitle: z
    .string()
    .trim()
    .min(1, 'Account title is required.')
    .max(120, 'Account title must be 120 characters or fewer.'),
  accountNumber: z
    .string()
    .trim()
    .min(4, 'Account number must be at least 4 characters.')
    .max(40, 'Account number must be 40 characters or fewer.'),
  iban: z.string().trim().refine(isValidIban, 'Enter a valid IBAN, for example PK36 SCBL 0000 0011 2345 6702.'),
});

type FormValues = z.infer<typeof formSchema>;
const FIELDS = ['paymentMethodId', 'bankName', 'accountTitle', 'accountNumber', 'iban'] as const;

const EMPTY_VALUES: FormValues = { paymentMethodId: '', bankName: '', accountTitle: '', accountNumber: '', iban: '' };

const valuesOf = (account: BankAccount | null): FormValues =>
  account
    ? {
        paymentMethodId: account.paymentMethod?.id ?? '',
        bankName: account.bankName,
        accountTitle: account.accountTitle,
        accountNumber: account.accountNumber,
        // Stored without spaces; shown the way it is printed on a cheque book.
        iban: account.iban ? formatIban(account.iban) : '',
      }
    : EMPTY_VALUES;

function BankAccountFormDialog({
  open,
  onClose,
  account,
}: {
  open: boolean;
  onClose: () => void;
  account: BankAccount | null;
}) {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);

  const form = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: valuesOf(account),
  });

  const { reset, setValue } = form;
  useEffect(() => {
    if (!open) return;
    reset(valuesOf(account));
  }, [open, account, reset]);

  const applyServerErrors = useServerErrors<FormValues>(form.setError, FIELDS);

  const methods = useAccountMethodOptions(account?.paymentMethod);
  const methodId = useWatch({ control: form.control, name: 'paymentMethodId' });

  // A new account starts on Bank, since most accounts are bank accounts, or on the
  // first method there is. Not dirty: it is the form's starting point, not an edit.
  // An existing account with no method is left to the administrator to choose.
  useEffect(() => {
    if (account || methodId !== '') return;
    const start = methods.options.find((method) => method.name.toLowerCase() === 'bank') ?? methods.options[0];
    if (start) setValue('paymentMethodId', start.id);
  }, [account, setValue, methodId, methods.options]);

  const methodField = form.register('paymentMethodId');

  /**
   * A wallet is named after its provider, so choosing JazzCash fills in
   * "JazzCash". Only over a name the administrator has not typed: one that is
   * blank, or still the previous method's own name. Moving back to Bank clears
   * such a name again, since a bank account is named after its bank.
   */
  const fillNameFromMethod = (previousId: string, nextId: string) => {
    const previous = methods.options.find((method) => method.id === previousId);
    const next = methods.options.find((method) => method.id === nextId);
    const name = form.getValues('bankName').trim();
    if (!next || (name !== '' && name !== previous?.name)) return;

    const filled = GENERIC_METHOD_NAMES.has(next.name.toLowerCase()) ? '' : next.name;
    if (filled !== name) {
      form.setValue('bankName', filled, { shouldDirty: true, shouldValidate: form.formState.isSubmitted });
    }
  };

  const mutation = useMutation({
    mutationFn: async (values: FormValues) => {
      if (!account) {
        return createBankAccount({
          bankName: values.bankName,
          accountTitle: values.accountTitle,
          accountNumber: values.accountNumber,
          paymentMethodId: values.paymentMethodId,
          ...(values.iban === '' ? {} : { iban: values.iban }),
        });
      }

      // The IBAN is compared as the server will hold it, so regrouping or
      // re-casing it is not a change. It is sent as typed: the server normalises it.
      const ibanChanged = normaliseIban(values.iban) !== (account.iban ?? '');
      const changes: BankAccountUpdate = {
        ...(values.paymentMethodId === (account.paymentMethod?.id ?? '')
          ? {}
          : { paymentMethodId: values.paymentMethodId }),
        ...(values.bankName === account.bankName ? {} : { bankName: values.bankName }),
        ...(values.accountTitle === account.accountTitle ? {} : { accountTitle: values.accountTitle }),
        ...(values.accountNumber === account.accountNumber ? {} : { accountNumber: values.accountNumber }),
        // `null` is how the API clears it.
        ...(ibanChanged ? { iban: values.iban === '' ? null : values.iban } : {}),
      };
      // Trailing spaces and the like leave the form dirty with nothing to send, and
      // the server answers an empty change with an error.
      return Object.keys(changes).length === 0 ? account : updateBankAccount(account.id, changes);
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: bankAccountsQueryKey });
      onClose();
    },
    onError: (error) => setFormError(applyServerErrors(error)),
  });

  return (
    <FormDialog
      open={open}
      onClose={onClose}
      title={account ? `Edit ${account.bankName} account` : 'Add bank account or wallet'}
      description={
        account ? 'Payments already recorded keep the account as it was named when they were taken.' : undefined
      }
      onSubmit={form.handleSubmit((values) => {
        setFormError(null);
        mutation.mutate(values);
      })}
      submitLabel={account ? 'Save changes' : 'Create account'}
      pendingLabel="Saving…"
      isPending={mutation.isPending}
      submitDisabled={account !== null && !form.formState.isDirty}
      formError={formError}
    >
      <Field
        label="Payment method"
        required
        description={
          methods.isError
            ? 'Payment methods could not be loaded. Close this and try again.'
            : 'Bank for a bank account, or the wallet it is: JazzCash, Easypaisa. Payments by this method are offered this account.'
        }
        error={form.formState.errors.paymentMethodId?.message}
        span="full"
      >
        {(controlProps) => (
          // Controlled as well as registered: the options arrive after the form's
          // value, and a select left to itself would not move onto it when they do.
          <Select
            {...controlProps}
            {...methodField}
            value={methodId}
            disabled={methods.isPending}
            onChange={(event) => {
              const previousId = form.getValues('paymentMethodId');
              void methodField.onChange(event);
              fillNameFromMethod(previousId, event.target.value);
            }}
          >
            {methodId === '' && (
              <option value="" disabled>
                {methods.isPending ? 'Loading payment methods…' : 'Choose a payment method'}
              </option>
            )}
            {methods.options.map((method) => (
              <option key={method.id} value={method.id} disabled={method.retired}>
                {method.retired ? `${method.name} (not active)` : method.name}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field label="Bank or wallet name" required error={form.formState.errors.bankName?.message} span="full">
        {(controlProps) => (
          <Input {...controlProps} autoComplete="off" placeholder="HBL" {...form.register('bankName')} />
        )}
      </Field>

      <Field
        label="Account title"
        required
        description="The name the account is held in."
        error={form.formState.errors.accountTitle?.message}
        span="full"
      >
        {(controlProps) => (
          <Input {...controlProps} autoComplete="off" placeholder={APP_NAME} {...form.register('accountTitle')} />
        )}
      </Field>

      {/* No `inputMode="numeric"`: some banks print letters or dashes in the number. */}
      <Field label="Account number" required error={form.formState.errors.accountNumber?.message} span="full">
        {(controlProps) => (
          <Input {...controlProps} autoComplete="off" className="tabular" {...form.register('accountNumber')} />
        )}
      </Field>

      <Field
        label="IBAN"
        description="Optional. Spaces and capitals do not matter."
        error={form.formState.errors.iban?.message}
        span="full"
      >
        {(controlProps) => (
          <Input
            {...controlProps}
            autoComplete="off"
            autoCapitalize="characters"
            spellCheck={false}
            className="tabular"
            placeholder="PK36 SCBL 0000 0011 2345 6702"
            {...form.register('iban')}
          />
        )}
      </Field>
    </FormDialog>
  );
}
