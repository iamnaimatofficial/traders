import { z } from 'zod';
import { hasAnyChange } from '../../utils/query.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Payment methods are configurable data, not an enum.
 *
 * A standard set — Cash, Bank, JazzCash, Easypaisa, Other — is created at
 * first-run setup, but nothing branches on those names: a shop settles by
 * cheque, a mobile wallet or anything else, and adding one must not need a
 * release. The one thing the application does read is `isCash`.
 *
 * The 30-character ceiling matches the free-text `paymentMethod` column these
 * names are snapshotted into, so a name can never be too long to record.
 */
const nameField = z
  .string(whenMissing('Payment method name is required.'))
  .trim()
  .min(2, 'Payment method name must be at least 2 characters.')
  .max(30, 'Payment method name must be 30 characters or fewer.');

export const createPaymentMethodSchema = z.object({
  name: nameField,
  /**
   * Defaults to false, which is the safe direction: a method wrongly counted as
   * cash overstates the drawer, while one wrongly left out merely understates
   * it and is obvious the moment somebody counts.
   */
  isCash: z.boolean().default(false),
  active: z.boolean().default(true),
});

export const updatePaymentMethodSchema = z
  .object({
    name: nameField.optional(),
    isCash: z.boolean().optional(),
    active: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export type CreatePaymentMethodInput = z.infer<typeof createPaymentMethodSchema>;
export type UpdatePaymentMethodInput = z.infer<typeof updatePaymentMethodSchema>;
