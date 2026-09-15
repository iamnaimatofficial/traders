import { z } from 'zod';

/** Matches the server cap: the letterhead prints every stored number. */
export const PHONE_LIMIT = 4;

/** Mirrors the server's `updateBusinessSchema`, including its wording. */
export const businessFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Business name must be at least 2 characters.')
    .max(150, 'Business name must be 150 characters or fewer.'),
  address: z.string().trim().max(500, 'Address must be 500 characters or fewer.'),
  /**
   * Contact numbers in print order.
   *
   * A wholly blank row is legal here and dropped on submit — a row the user has
   * cleared but not removed must not block the save. A row with a name and no
   * number is a mistake, and is reported against that row.
   */
  phones: z
    .array(
      z.object({
        label: z.string().trim().max(40, 'Name must be 40 characters or fewer.'),
        number: z.string().trim().max(50, 'Phone number must be 50 characters or fewer.'),
      }),
    )
    .max(PHONE_LIMIT, `Store at most ${PHONE_LIMIT} phone numbers.`)
    .superRefine((rows, ctx) => {
      rows.forEach((row, index) => {
        if (row.label.length > 0 && row.number.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, 'number'],
            message: 'Enter a number, or clear the name to drop this row.',
          });
        }
      });
    }),
  invoicePrefix: z
    .string()
    .trim()
    .min(1, 'Invoice prefix is required.')
    .max(12, 'Invoice prefix must be 12 characters or fewer.')
    .regex(/^[A-Za-z0-9-/]+$/, 'Invoice prefix may contain letters, numbers, hyphens and slashes only.'),
  currency: z.string().trim().min(1, 'Currency is required.').max(8, 'Currency must be 8 characters or fewer.'),
  timezone: z
    .string()
    .trim()
    .min(1, 'Time zone is required.')
    .max(64, 'Time zone must be 64 characters or fewer.'),
  defaultPaymentMethod: z
    .string()
    .trim()
    .min(2, 'Default payment method must be at least 2 characters.')
    .max(30, 'Default payment method must be 30 characters or fewer.'),
  lowStockThreshold: z.coerce
    .number({ invalid_type_error: 'Low stock threshold must be a number.' })
    .nonnegative('Low stock threshold cannot be negative.'),
  /** Empty string means "no default"; the server stores null. */
  defaultCustomerTypeId: z.string(),
  invoiceNote: z.string().trim().max(300, 'Invoice note must be 300 characters or fewer.'),
  invoiceShowSku: z.boolean(),
});

export type BusinessFormValues = z.infer<typeof businessFormSchema>;
