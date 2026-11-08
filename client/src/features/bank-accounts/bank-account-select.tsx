import { useEffect } from 'react';
import type { ComponentProps } from 'react';
import { Select } from '@/components/ui/field';
import { isCashMethod, usePaymentMethodOptions } from '@/features/payment-methods/use-payment-methods';
import { useActiveBankAccounts } from './use-bank-accounts';
import type { BankAccount } from './bank-accounts.api';

/** "Meezan Bank · 0123456789", with "(default)" after the account new payments start on. */
const bankAccountOptionLabel = (account: Pick<BankAccount, 'bankName' | 'accountNumber' | 'isDefault'>) =>
  `${account.bankName} · ${account.accountNumber}${account.isDefault ? ' (default)' : ''}`;

/**
 * "Which account" under a payment method, for the forms that take a payment.
 *
 * It appears only when the chosen method is known not to be cash — money in the
 * drawer is in no account — and the shop has at least one account to name. With
 * no account the server's own rule applies, so there is nothing to ask.
 *
 * Controlled, like `PaymentMethodSelect`: when the value is empty it is set to the
 * default account (or the first, if there is no default), but only once the list
 * has loaded, so the form never picks one account and then changes to another.
 * A value that is not among the active accounts (an account since closed that a
 * record already uses) is kept and shown, marked, rather than silently replaced.
 *
 * Switching the method to Cash is the form's to handle: it clears the value. This
 * component only hides itself.
 */
export function BankAccountSelect({
  methodName,
  value,
  onChange,
  ...props
}: {
  /** The payment method as the form has it, to tell whether an account applies. */
  methodName: string;
  value: string;
  onChange: (id: string) => void;
} & Omit<ComponentProps<typeof Select>, 'value' | 'onChange'>) {
  const { options } = usePaymentMethodOptions();
  const { accounts, isReady } = useActiveBankAccounts();

  const applies = isCashMethod(options, methodName) === false && accounts.length > 0;
  // Normally the default. A shop can have active accounts and no default (the only
  // active account was deactivated and later brought back), and then the first one
  // — the server lists the default first, then by bank name — is what the select
  // shows. Choosing it keeps the form's value the same as what is on screen, rather
  // than leaving the form empty under a select that looks filled in.
  const startId = (accounts.find((account) => account.isDefault) ?? accounts[0])?.id;

  useEffect(() => {
    if (applies && isReady && value === '' && startId !== undefined) onChange(startId);
  }, [applies, isReady, onChange, startId, value]);

  if (!applies) return null;

  const known = value === '' || accounts.some((account) => account.id === value);

  return (
    <Select {...props} value={value} onChange={(event) => onChange(event.target.value)}>
      {accounts.map((account) => (
        <option key={account.id} value={account.id}>
          {bankAccountOptionLabel(account)}
        </option>
      ))}
      {!known && <option value={value}>{value} (not active)</option>}
    </Select>
  );
}
