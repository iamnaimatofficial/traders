import { z } from 'zod';

/**
 * Shared field rules. The client mirrors these with the same messages so a
 * user sees identical wording whether validation ran in the browser or on the
 * server — but the server's copy is the one that decides.
 */
export const emailField = z
  .string({ required_error: 'Email address is required.' })
  .trim()
  .toLowerCase()
  .min(1, 'Email address is required.')
  .max(190, 'Email address is too long.')
  .email('Enter a valid email address.');

export const passwordField = z
  .string({ required_error: 'Password is required.' })
  .min(8, 'Password must be at least 8 characters.')
  .max(128, 'Password must be 128 characters or fewer.');

export const nameField = z
  .string({ required_error: 'Name is required.' })
  .trim()
  .min(2, 'Name must be at least 2 characters.')
  .max(100, 'Name must be 100 characters or fewer.');

export const loginSchema = z.object({
  email: emailField,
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
    .default('Naimat Traders'),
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
