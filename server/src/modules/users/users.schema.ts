import { z } from 'zod';
import { emailField, nameField, passwordField } from '../auth/auth.schema.js';
import { hasAnyChange, listQuerySchemaWith } from '../../utils/query.js';

export { idParamSchema } from '../../utils/query.js';

/**
 * User request shapes.
 *
 * A role is referenced by id, not by name: roles are data now, so the set of
 * valid values is a table rather than something a schema can enumerate. Whether
 * the role exists and is assignable is checked in the service, which is the only
 * place that can ask the database.
 */

export const listUsersQuerySchema = listQuerySchemaWith({
  roleId: z.union([z.string().uuid('That role is not valid.'), z.literal('all')]).default('all'),
});

/**
 * The area routes a user works.
 *
 * Only meaningful for an order booker; the service refuses routes for a user
 * whose role cannot book orders, rather than silently storing assignments that
 * would never be used.
 */
const routeIdsField = z
  .array(z.string().uuid('That area is not valid.'))
  .max(50, 'A user may hold at most 50 routes.')
  .transform((values) => [...new Set(values)]);

export const createUserSchema = z.object({
  name: nameField,
  email: emailField,
  password: passwordField,
  roleId: z.string({ required_error: 'Choose a role.' }).uuid('Choose a valid role.'),
  routeIds: routeIdsField.default([]),
  active: z.boolean().default(true),
});

export const updateUserSchema = z
  .object({
    name: nameField.optional(),
    email: emailField.optional(),
    password: passwordField.optional(),
    roleId: z.string().uuid('Choose a valid role.').optional(),
    /** When present, replaces the user's assigned routes as a set. */
    routeIds: routeIdsField.optional(),
    active: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
