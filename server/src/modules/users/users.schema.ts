import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { emailField, nameField, passwordField } from '../auth/auth.schema.js';

export const idParamSchema = z.object({
  id: z.string().uuid('That record identifier is not valid.'),
});

export const listUsersQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  status: z.enum(['active', 'inactive', 'all']).default('all'),
  role: z.enum([UserRole.ADMIN, UserRole.STAFF, 'all']).default('all'),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const createUserSchema = z.object({
  name: nameField,
  email: emailField,
  password: passwordField,
  role: z.nativeEnum(UserRole, { errorMap: () => ({ message: 'Choose a role.' }) }),
  active: z.boolean().default(true),
});

/**
 * Update accepts a partial body. `password` is optional and, when omitted,
 * leaves the stored hash untouched — an empty string is rejected rather than
 * silently clearing the credential.
 */
export const updateUserSchema = z
  .object({
    name: nameField.optional(),
    email: emailField.optional(),
    password: passwordField.optional(),
    role: z.nativeEnum(UserRole).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No changes were supplied.' });

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
