import { z } from 'zod';
import { hasAnyChange, listQuerySchema, optionalText } from '../../utils/query.js';
import { ALL_PERMISSIONS } from './permissions.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Role request shapes.
 *
 * A role's granted permissions are validated against the code catalogue rather
 * than accepted as free text: a role holding a key nothing enforces would look
 * like access that does not exist.
 */

const roleNameField = z
  .string(whenMissing('Role name is required.'))
  .trim()
  .min(2, 'Role name must be at least 2 characters.')
  .max(60, 'Role name must be 60 characters or fewer.');

const permissionsField = z
  .array(
    z.string().refine((value) => (ALL_PERMISSIONS as string[]).includes(value), {
      message: 'That permission does not exist.',
    }),
  )
  .max(ALL_PERMISSIONS.length, 'Too many permissions.')
  // The same key twice is not an error worth rejecting a form over; it means
  // the same thing as once.
  .transform((values) => [...new Set(values)]);

export const listRolesQuerySchema = listQuerySchema;

export const createRoleSchema = z.object({
  name: roleNameField,
  description: optionalText(300, 'Description'),
  permissions: permissionsField.default([]),
  active: z.boolean().default(true),
});

export const updateRoleSchema = z
  .object({
    name: roleNameField.optional(),
    description: optionalText(300, 'Description'),
    /** When present, replaces the role's grants as a set. */
    permissions: permissionsField.optional(),
    active: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export type ListRolesQuery = z.infer<typeof listRolesQuerySchema>;
export type CreateRoleInput = z.infer<typeof createRoleSchema>;
export type UpdateRoleInput = z.infer<typeof updateRoleSchema>;
