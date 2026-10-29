import { useEffect } from 'react';
import type { ComponentProps } from 'react';
import { Select } from '@/components/ui/field';
import { pickDefaultMethod, useDefaultPaymentMethod, usePaymentMethodNames } from './use-payment-methods';

/**
 * "Paid by" as a dropdown of the shop's own payment methods, starting on Cash.
 *
 * Controlled, so a form can keep its own value: when the value is empty (a new
 * payment) it is set to the business default — or Cash — as soon as the choices
 * and the business settings are known. A value that is not among the active methods (an old expense paid by
 * a method since retired) is kept and shown, marked, rather than silently
 * replaced, so editing a record never changes how it was paid.
 */
export function PaymentMethodSelect({
  value,
  onChange,
  ...props
}: {
  value: string;
  onChange: (value: string) => void;
} & Omit<ComponentProps<typeof Select>, 'value' | 'onChange'>) {
  const { names } = usePaymentMethodNames();
  const preferred = useDefaultPaymentMethod();

  useEffect(() => {
    // Waits for the business settings, so its own default beats the Cash fallback.
    if (value.trim() === '' && preferred !== undefined) onChange(pickDefaultMethod(names, preferred));
  }, [names, onChange, preferred, value]);

  // "cash" and "Cash" are the same method; show the one the list spells.
  const matched = names.find((name) => name.toLowerCase() === value.trim().toLowerCase());
  const known = matched !== undefined;

  return (
    <Select {...props} value={matched ?? value} onChange={(event) => onChange(event.target.value)}>
      {names.map((name) => (
        <option key={name} value={name}>
          {name}
        </option>
      ))}
      {!known && value.trim() !== '' && <option value={value}>{value} (not active)</option>}
    </Select>
  );
}
