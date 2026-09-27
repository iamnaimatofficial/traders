import { z } from 'zod';
import { optionalText } from '../../utils/query.js';
import { moneyField } from '../../utils/numeric.js';

/**
 * Credit and ledger request shapes.
 */

/** Which side of the balance an outstanding list should show. */
export const outstandingFilter = z.enum(['owing', 'settled', 'advance', 'all']).default('owing');

export const listOutstandingQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  status: z.enum(['active', 'inactive', 'all']).default('active'),
  balance: outstandingFilter,
  /**
   * The recovery round the party sits on.
   *
   * `none` is its own case rather than a missing value: a walk-in on no round
   * is exactly who a collector wants to find when they are reconciling what is
   * left after the rounds are done.
   *
   * Customers only. Suppliers have no rounds, and the supplier list ignores
   * this the same way it reports no credit limit — one schema for both
   * endpoints, with the columns that do not apply left empty.
   */
  areaId: z
    .union([z.string().uuid('That area route is not valid.'), z.literal('all'), z.literal('none')])
    .default('all'),
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(25),
});

export const listLedgerQuerySchema = z.object({
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(25),
});

/**
 * A manual ledger correction.
 *
 * This is the MVP's only way to put a charge on a supplier account, because the
 * plan explicitly excludes a purchase module and forbids fabricating purchase
 * documents to make the ledger look complete. It is equally the way to correct a
 * customer balance — a write-off, a goodwill credit, a keying error found later.
 *
 * `direction` is required rather than inferred from a signed amount, so the
 * operator states their intent and the sign convention never has to be guessed
 * at a call site.
 */
export const createAdjustmentSchema = z
  .object({
    direction: z.enum(['increase', 'decrease'], {
      errorMap: () => ({ message: 'Choose whether this increases or decreases the balance.' }),
    }),
    amount: moneyField('Amount'),
    date: z.coerce.date().optional(),
    /** Required: an unexplained balance change is worse than no adjustment. */
    reason: z
      .string({ required_error: 'A reason is required.' })
      .trim()
      .min(3, 'Explain why the balance is being adjusted.')
      .max(500, 'Reason must be 500 characters or fewer.'),
    notes: optionalText(500, 'Notes'),
  })
  .refine((value) => Number(value.amount) > 0, {
    path: ['amount'],
    message: 'Amount must be greater than zero.',
  })
  .refine((value) => !value.date || value.date.getTime() <= Date.now() + 60_000, {
    path: ['date'],
    message: 'The date cannot be in the future.',
  });

export type ListOutstandingQuery = z.infer<typeof listOutstandingQuerySchema>;
export type ListLedgerQuery = z.infer<typeof listLedgerQuerySchema>;
export type CreateAdjustmentInput = z.infer<typeof createAdjustmentSchema>;
