import { z } from 'zod';
import { nameField, optionalText } from '../../utils/query.js';

/**
 * Product categories.
 *
 * The smallest piece of master data: every product requires one, so categories
 * have to exist before the catalogue can be built.
 */
export const createCategorySchema = z.object({
  name: nameField('Category name', { min: 2, max: 80 }),
  description: optionalText(500, 'Description'),
  active: z.boolean().default(true),
});

export const updateCategorySchema = z
  .object({
    name: nameField('Category name', { min: 2, max: 80 }).optional(),
    description: optionalText(500, 'Description'),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No changes were supplied.' });

export type CreateCategoryInput = z.infer<typeof createCategorySchema>;
export type UpdateCategoryInput = z.infer<typeof updateCategorySchema>;
