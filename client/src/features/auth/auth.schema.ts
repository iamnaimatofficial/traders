import { z } from 'zod';

/**
 * Client-side form schemas.
 *
 * These mirror the server's rules and use the same wording so a user sees one
 * consistent message wherever validation runs. They exist purely to give fast
 * feedback — the server validates every request independently and its verdict
 * is the one that decides whether anything is written.
 */

export const loginFormSchema = z.object({
  email: z.string().trim().min(1, 'Email address is required.').email('Enter a valid email address.'),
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
