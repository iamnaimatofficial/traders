import { UserRole } from '@prisma/client';
import { z } from 'zod';
import { emailField, nameField, passwordField } from '../auth/auth.schema.js';
import { listQuerySchemaWith } from '../../utils/query.js';

// Re-exported so route files in this module keep a single import for their
// schemas; the definition itself is shared across every resource.
export { idParamSchema } from '../../utils/query.js';

export const listUsersQuerySchema = listQuerySchemaWith({
  role: z.enum([UserRole.ADMIN, UserRole.STAFF, 'all']).default('all'),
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
