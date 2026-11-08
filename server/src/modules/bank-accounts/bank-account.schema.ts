import { z } from 'zod';
import { hasAnyChange } from '../../utils/query.js';

/**
 * Bank accounts.
 *
 * Everything an administrator types is trimmed, so a number pasted with a
 * trailing space is the same number — which matters because the database
 * enforces uniqueness among active accounts on the exact stored text.
 */

/** Two letters, two digits, then 11–30 letters or digits, as the design specifies. */
const IBAN_PATTERN = /^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/;

const bankNameField = z
  .string({ required_error: 'Bank name is required.' })
  .trim()
  .min(1, 'Bank name is required.')
  .max(80, 'Bank name must be 80 characters or fewer.');

const accountTitleField = z
  .string({ required_error: 'Account title is required.' })
  .trim()
  .min(1, 'Account title is required.')
  .max(120, 'Account title must be 120 characters or fewer.');

const accountNumberField = z
  .string({ required_error: 'Account number is required.' })
  .trim()
  .min(4, 'Account number must be at least 4 characters.')
  .max(40, 'Account number must be 40 characters or fewer.');

/**
 * An IBAN is typed in groups of four and in whatever case the bank printed it, so
 * it is normalised here — spaces removed, upper case — before it is checked or
 * stored. A blank value means "no IBAN" and becomes `null`, so clearing the field
 * in the form clears the column.
 */
const ibanField = z
  .string()
  .transform((value) => value.replace(/\s+/g, '').toUpperCase())
  .refine((value) => value === '' || IBAN_PATTERN.test(value), {
    message: 'Enter a valid IBAN, for example PK36SCBL0000001123456702.',
  })
  .transform((value) => (value === '' ? null : value))
  .nullable()
  .optional();

/**
 * Whether the list is narrowed to active or inactive accounts. The query string
 * carries text, so `true` and `false` are parsed rather than coerced — coercing
 * would read the string "false" as true.
 */
export const listBankAccountsQuerySchema = z.object({
  active: z
    .enum(['true', 'false'], { errorMap: () => ({ message: 'Active must be true or false.' }) })
    .transform((value) => value === 'true')
    .optional(),
});

/**
 * Deliberately no `isDefault` or `active` on create. Whether a new account is the
 * default is decided by whether the shop already has one, and a new account is
 * always active.
 */
export const createBankAccountSchema = z.object({
  bankName: bankNameField,
  accountTitle: accountTitleField,
  accountNumber: accountNumberField,
  iban: ibanField,
});

export const updateBankAccountSchema = z
  .object({
    bankName: bankNameField.optional(),
    accountTitle: accountTitleField.optional(),
    accountNumber: accountNumberField.optional(),
    iban: ibanField,
    /**
     * Only ever `true`. A default is replaced by making another account the
     * default, never simply unset, so there is no request that leaves the shop
     * without one other than deactivating its only account.
     */
    isDefault: z.literal(true, { errorMap: () => ({ message: 'Choose another account to be the default instead.' }) }).optional(),
    active: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export type ListBankAccountsQuery = z.infer<typeof listBankAccountsQuerySchema>;
export type CreateBankAccountInput = z.infer<typeof createBankAccountSchema>;
export type UpdateBankAccountInput = z.infer<typeof updateBankAccountSchema>;
