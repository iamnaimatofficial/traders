import { z } from 'zod';
import { documentEncodingSchema } from '../../utils/query.js';

/**
 * Recovery challan request shapes.
 *
 * The challan is always for one area: the sheet a collector carries names the
 * area and the day at its head, and a sheet covering several rounds is not a
 * round sheet. Filtering the *picker* by day is a screen concern, not a
 * document one.
 */

export const recoveryChallanQuerySchema = z.object({
  areaId: z.string({ required_error: 'Choose an area.' }).uuid('Choose a valid area.'),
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
