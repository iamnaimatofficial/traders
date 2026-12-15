import { z } from 'zod';
import { hasAnyChange } from '../../utils/query.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Units of measure are configurable data, not an enum.
 *
 * A standard set — pcs, ctn, bundle, kg — is created at first-run setup, but
 * nothing branches on those names: a shop is free to rename them, deactivate
 * them, or add its own. Names are short because they print in a narrow column
 * on the invoice.
 */
const unitNameField = z
  .string(whenMissing('Unit name is required.'))
  .trim()
  .min(1, 'Unit name is required.')
  .max(20, 'Unit name must be 20 characters or fewer.');

export const createUnitSchema = z.object({
  name: unitNameField,
  active: z.boolean().default(true),
});

export const updateUnitSchema = z
  .object({
    name: unitNameField.optional(),
    active: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export type CreateUnitInput = z.infer<typeof createUnitSchema>;
export type UpdateUnitInput = z.infer<typeof updateUnitSchema>;
