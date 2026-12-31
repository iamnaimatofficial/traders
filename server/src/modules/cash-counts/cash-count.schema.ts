import { z } from 'zod';
import { moneyField } from '../../utils/numeric.js';
import { optionalText } from '../../utils/query.js';
import { whenMissing } from '../../utils/zod-messages.js';

/** The notes that can be counted, largest first. The client keeps the same list. */
export const DENOMINATIONS = [5000, 1000, 500, 100, 50, 20, 10] as const;

const MAX_QUANTITY = 99_999;

const lineSchema = z.object({
  denomination: z
    .number(whenMissing('Choose a note.'))
    .refine((value) => (DENOMINATIONS as readonly number[]).includes(value), 'That is not a note that can be counted.'),
  quantity: z
    .number(whenMissing('Quantity is required.'))
    .int('Quantity must be a whole number.')
    .min(0, 'Quantity cannot be below zero.')
    .max(MAX_QUANTITY, `Quantity may not exceed ${MAX_QUANTITY}.`),
});

const counted = {
  lines: z
    .array(lineSchema)
    .max(DENOMINATIONS.length)
    .refine((lines) => new Set(lines.map((line) => line.denomination)).size === lines.length, {
      message: 'Each note may appear only once.',
    })
    // A note counted as none is not part of the count.
    .transform((lines) => lines.filter((line) => line.quantity > 0)),
  bankAmount: moneyField('Bank amount').default('0'),
};

const hasSomething = (value: { lines: unknown[]; bankAmount: string }) =>
  value.lines.length > 0 || Number(value.bankAmount) > 0;
const nothingCounted = { path: ['lines'], message: 'Count at least one note first.' };

export const saveDraftSchema = z.object(counted).refine(hasSomething, nothingCounted);

export const finalizeSchema = z
  .object({
    ...counted,
    use: z.enum(['DRAWER', 'EXTRA', 'NONE']),
    /**
     * Cash in hand as the person saw it when they confirmed. Refused when it has moved
     * since, so nobody agrees to one difference and records another. May be below zero.
     */
    expectedCash: z
      .string()
      .regex(/^-?\d{1,12}(\.\d{1,2})?$/, 'Expected cash must be an amount.')
      .optional(),
    note: optionalText(200, 'Note'),
  })
  .refine(hasSomething, nothingCounted)
  // A bank amount alone would otherwise set the drawer to nothing.
  .refine((value) => value.use === 'NONE' || value.lines.length > 0, nothingCounted)
  .refine((value) => value.use !== 'DRAWER' || value.expectedCash !== undefined, {
    path: ['expectedCash'],
    message: 'Expected cash is required.',
  });

export const listCashCountsQuerySchema = z.object({
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(20),
});

export type SaveDraftInput = z.infer<typeof saveDraftSchema>;
export type FinalizeInput = z.infer<typeof finalizeSchema>;
export type ListCashCountsQuery = z.infer<typeof listCashCountsQuerySchema>;
