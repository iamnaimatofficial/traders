import { z } from 'zod';

/**
 * Client-side form schemas.
 *
 * These mirror the server's rules and use the same wording so a user sees one
 * consistent message wherever validation runs. They exist purely to give fast
 * feedback — the server validates every request independently and its verdict
 * is the one that decides whether anything is written.
 */

/**
 * One box for either identifier.
 *
 * Deliberately not `.email()`: staff sign in with a phone number, and most of
 * them have no email address at all. Which column to look in is the server's
 * decision — it reads the presence of an `@` — so the form does not ask the
 * user to classify what they already know, and does not reject a phone number
 * for failing to look like an email.
 *
 * Length is the only shape checked here, matching the server's own bound.
 */
export const loginFormSchema = z.object({
  identifier: z
    .string()
    .trim()
    .min(1, 'Enter your phone number or email address.')
    .max(190, 'That is too long to be a phone number or an email address.'),
  password: z.string().min(1, 'Password is required.'),
});

export const setupFormSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(100, 'Name must be 100 characters or fewer.'),
  businessName: z
    .string()
    .trim()
    .min(2, 'Business name must be at least 2 characters.')
    .max(150, 'Business name must be 150 characters or fewer.'),
  email: z.string().trim().min(1, 'Email address is required.').email('Enter a valid email address.'),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(128, 'Password must be 128 characters or fewer.'),
});

export const changePasswordFormSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password.'),
    newPassword: z.string().min(8, 'Password must be at least 8 characters.').max(128, 'Password must be 128 characters or fewer.'),
    confirmPassword: z.string().min(1, 'Confirm the new password.'),
  })
  .refine((value) => value.newPassword === value.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The passwords do not match.',
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    path: ['newPassword'],
    message: 'The new password must be different from the current one.',
  });

export type LoginFormValues = z.infer<typeof loginFormSchema>;
export type SetupFormValues = z.infer<typeof setupFormSchema>;
export type ChangePasswordFormValues = z.infer<typeof changePasswordFormSchema>;
