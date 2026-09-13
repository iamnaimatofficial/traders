import { z } from 'zod';
import { RouteDay } from '@prisma/client';
import { documentEncodingSchema } from '../../utils/query.js';

/**
 * Recovery challan request shapes.
 *
 * One request, any number of rounds. A challan used to be for exactly one area,
 * which made the common jobs awkward: a manager printing every round for
 * Tuesday had to pull six sheets one at a time, and printing the whole week
 * meant doing that for each day.
 *
 * Two optional filters, combined with AND:
 *
 *   (nothing)                    every active round, every day
 *   routeDays=TUESDAY            every round walked on Tuesday
 *   routeDays=MONDAY,TUESDAY     every round on either day
 *   areaIds=<a>,<b>              exactly those two rounds
 *   routeDays=TUESDAY&areaIds=<a>  that round, if it is walked on Tuesday
 *   orderBookerId=<user>         every round that booker works
 *
 * All three are "narrow what you would otherwise get", so leaving one out
 * widens rather than empties — which is why the no-filter case is everything
 * rather than nothing.
 */

/**
 * Accepts a repeated parameter (`?areaIds=a&areaIds=b`), a comma-separated one
 * (`?areaIds=a,b`) or a single value, and normalises all three to an array.
 *
 * The repeated form is what Express's query parser produces from a URLSearchParams
 * built by the browser; the comma form is what a person types or pastes. Both
 * reach the same place rather than one of them silently meaning nothing.
 */
function multiValue(): z.ZodEffects<z.ZodTypeAny, string[], unknown> {
  return z.preprocess((value) => {
    if (value === undefined || value === null || value === '') return undefined;
    const parts = Array.isArray(value) ? value : [value];
    return parts
      .flatMap((part) => String(part).split(','))
      .map((part) => part.trim())
      .filter((part) => part !== '');
  }, z.array(z.string())) as z.ZodEffects<z.ZodTypeAny, string[], unknown>;
}

export const recoveryChallanQuerySchema = z.object({
  areaIds: multiValue()
    .pipe(z.array(z.string().uuid('Choose a valid area.')).max(60, 'Too many areas in one challan.'))
    .optional(),
  routeDays: multiValue()
    .pipe(z.array(z.nativeEnum(RouteDay, { errorMap: () => ({ message: 'Choose a valid route day.' }) })))
    .optional(),
  orderBookerId: z.string().uuid('Choose a valid order booker.').optional(),
});

/**
 * `?download=true` asks for the PDF as an attachment; the default previews it
 * inline. Literals rather than `z.coerce.boolean()`, which would read the
 * string "false" as true.
 */
export const recoveryChallanPdfQuerySchema = recoveryChallanQuerySchema.merge(documentEncodingSchema).extend({
  download: z
    .union([z.literal('true'), z.literal('false')])
    .optional()
    .transform((value) => value === 'true'),
});

export type RecoveryChallanQuery = z.infer<typeof recoveryChallanQuerySchema>;
export type RecoveryChallanPdfQuery = z.infer<typeof recoveryChallanPdfQuerySchema>;
