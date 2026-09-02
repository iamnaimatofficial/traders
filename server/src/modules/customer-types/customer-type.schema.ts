import { z } from 'zod';
import { nameField } from '../../utils/query.js';

/**
 * Customer types are configurable data, not an enum.
 *
 * "Regular" and "Wholesale" are created during first-run setup as starting
 * values, but nothing in the system branches on those names — a business is free
 * to rename them, deactivate them, or add its own.
 */
export const createCustomerTypeSchema = z.object({
  name: nameField('Customer type name', { min: 2, max: 60 }),
  active: z.boolean().default(true),
});

export const updateCustomerTypeSchema = z
  .object({
    name: nameField('Customer type name', { min: 2, max: 60 }).optional(),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No changes were supplied.' });

export type CreateCustomerTypeInput = z.infer<typeof createCustomerTypeSchema>;
export type UpdateCustomerTypeInput = z.infer<typeof updateCustomerTypeSchema>;
