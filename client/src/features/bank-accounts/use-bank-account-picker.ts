import { useEffect } from 'react';
import { isCashMethod, usePaymentMethodOptions } from '@/features/payment-methods/use-payment-methods';
import { useActiveBankAccounts } from './use-bank-accounts';

/**
 * Whether a form should ask "which account" for the payment method it has.
 *
 * Only when the method is known not to be cash — money in the drawer is in no
 * account — and the shop has at least one active account to name. With none, the
 * server's own rule applies and there is nothing to ask.
 */
export function useBankAccountPickerState(methodName: string) {
  const { options } = usePaymentMethodOptions();
  const { accounts, isReady } = useActiveBankAccounts();
  const cash = isCashMethod(options, methodName);

  return {
    accounts,
    isReady,
    /** The method is known to be cash. */
    isCash: cash === true,
    /** The account picker belongs on the form. */
    applies: cash === false && accounts.length > 0,
  };
}

/**
 * The form's half of the account picker: an account is held only while the picker
 * is on screen to show it.
 *
 * `BankAccountSelect` hides itself when it does not apply but cannot clear what the
 * form holds. This does, and it works from the method the form has *now*, what the
 * method list says *now* and the accounts the shop has *now*, not from the user's
 * change. Each matters: the method list can arrive after the user has chosen and
 * show that the method counts as cash (until it lands the form only has its
 * fallback list, in which "Bank" is not cash); the method can stop being one the
 * shop offers; and the last account can be closed while the form is open. In each
 * case the picker goes, and a value left behind would be sent, and refused, for a
 * field the user cannot see.
 *
 * `onClear` should be stable (it is an effect dependency). Returns whether the
 * picker applies, so the form can leave out its label as well as its control, and
 * send an account only when it does.
 */
export function useBankAccountPicker({
  method,
  bankAccountId,
  onClear,
}: {
  /** The payment method as the form has it. */
  method: string;
  /** The account as the form has it; empty for none. */
  bankAccountId: string;
  /** Sets the form's account back to empty. */
  onClear: () => void;
}): boolean {
  const { applies } = useBankAccountPickerState(method);

  useEffect(() => {
    if (!applies && bankAccountId !== '') onClear();
  }, [applies, bankAccountId, onClear]);

  return applies;
}
