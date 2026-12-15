import { RouteDay } from '@prisma/client';
import { z } from 'zod';
import { hasAnyChange, listQuerySchemaWith, optionalText } from '../../utils/query.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Recovery areas.
 *
 * An area is a named round with a fixed day: "Iqbal Town, Mondays". The name is
 * configurable data; the day is not, because the week is not configurable.
 */

const areaNameField = z
  .string(whenMissing('Area name is required.'))
  .trim()
  .min(2, 'Area name must be at least 2 characters.')
  .max(80, 'Area name must be 80 characters or fewer.');

const routeDayField = z.nativeEnum(RouteDay, {
  error: 'Choose the day this route is walked.',
});

export const listRecoveryAreasQuerySchema = listQuerySchemaWith({
  /** Narrows the list to one day; `all` leaves it unfiltered. */
  routeDay: z.union([z.nativeEnum(RouteDay), z.literal('all')]).default('all'),
});

export const createRecoveryAreaSchema = z.object({
  name: areaNameField,
  routeDay: routeDayField,
  notes: optionalText(500, 'Notes'),
  active: z.boolean().default(true),
});

export const updateRecoveryAreaSchema = z
  .object({
    name: areaNameField.optional(),
    routeDay: routeDayField.optional(),
    notes: optionalText(500, 'Notes'),
    active: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export type ListRecoveryAreasQuery = z.infer<typeof listRecoveryAreasQuerySchema>;
export type CreateRecoveryAreaInput = z.infer<typeof createRecoveryAreaSchema>;
export type UpdateRecoveryAreaInput = z.infer<typeof updateRecoveryAreaSchema>;
