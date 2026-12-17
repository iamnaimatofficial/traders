import { z } from 'zod';
import { APP_NAME } from '../../config/brand.js';
import { formatCnic, isCnicShaped, normalisePhone, phoneDigitCount } from '../../utils/identity.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Shared field rules. The client mirrors these with the same messages so a
 * user sees identical wording whether validation ran in the browser or on the
 * server — but the server's copy is the one that decides.
 */
export const emailField = z
  .string(whenMissing('Email address is required.'))
  .trim()
  .toLowerCase()
  .min(1, 'Email address is required.')
  .max(190, 'Email address is too long.')
  .email('Enter a valid email address.');

export const passwordField = z
  .string(whenMissing('Password is required.'))
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password must be 128 characters or fewer.');

export const nameField = z
  .string(whenMissing('Name is required.'))
  .trim()
  .min(2, 'Name must be at least 2 characters.')
  .max(100, 'Name must be 100 characters or fewer.');

/**
 * A phone number, normalised to digits.
 *
 * The ceiling is E.164's 15 digits and the floor is a short landline. Kept
 * permissive on punctuation and strict on length: people type numbers a dozen
 * different ways, and rejecting a real number because of a bracket helps
 * nobody, but a five-digit "number" is a typo.
 */
export const phoneField = z
  .string(whenMissing('Phone number is required.'))
  .trim()
  .min(1, 'Phone number is required.')
  .max(30, 'Phone number is too long.')
  .refine((value) => /^\+?[\d\s().-]+$/.test(value), 'Enter a phone number using digits.')
  .refine((value) => phoneDigitCount(value) >= 7, 'That phone number is too short.')
  .refine((value) => phoneDigitCount(value) <= 15, 'That phone number is too long.')
  .transform(normalisePhone);

/**
 * The optional variants.
 *
 * `.optional()` is the OUTERMOST wrapper on every one of these, and the order
 * matters more than it looks. Inside it, the transform would run even when the
 * key is absent from the body, turning `undefined` into `null` and putting the
 * field into the parsed output — so a partial update that simply did not
 * mention the address would read as "clear the address" and wipe it.
 *
 * With the wrapper outside, an absent key stays absent and only an explicit
 * empty string clears the column. Blank means "not given"; missing means
 * "leave alone". (`optionalMoneyField` in `utils/numeric.ts` carries the same
 * warning, for the same reason.)
 */
export const optionalPhoneField = z
  .union([z.literal(''), phoneField])
  .transform((value) => (value === '' ? null : value))
  .optional();

export const optionalEmailField = z
  .union([z.literal(''), emailField])
  .transform((value) => (value === '' ? null : value))
  .optional();

export const cnicField = z
  .union([
    z.literal(''),
    z
      .string()
      .trim()
      .refine(isCnicShaped, 'A CNIC has 13 digits, like 12345-1234567-1.')
      .transform(formatCnic),
  ])
  .transform((value) => (value === '' ? null : value))
  .optional();

export const addressField = z
  .union([z.literal(''), z.string().trim().max(300, 'Address must be 300 characters or fewer.')])
  .transform((value) => (value === '' ? null : value))
  .optional();

/**
 * Sign-in accepts either identifier in one box.
 *
 * One field rather than two, and no "sign in with…" switch: the user knows
 * which of the two they have, and asking them to first classify it is a
 * decision the server can make for itself from the presence of an `@`.
 */
export const loginSchema = z.object({
  identifier: z
    .string(whenMissing('Enter your phone number or email address.'))
    .trim()
    .min(1, 'Enter your phone number or email address.')
    .max(190, 'That is too long to be a phone number or an email address.'),
  password: z.string().min(1, 'Password is required.'),
});

export const setupSchema = z.object({
  name: nameField,
  email: emailField,
  password: passwordField,
  businessName: z
    .string()
    .trim()
    .min(2, 'Business name must be at least 2 characters.')
    .max(150, 'Business name must be 150 characters or fewer.')
    .default(APP_NAME),
});

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password.'),
    newPassword: passwordField,
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ['newPassword'],
    message: 'The new password must be different from the current one.',
  });

export type LoginInput = z.infer<typeof loginSchema>;
export type SetupInput = z.infer<typeof setupSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
