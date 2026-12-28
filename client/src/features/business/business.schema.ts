import { z } from 'zod';
import { moneyInput } from '@/lib/form-schema';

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
    .number({ error: 'Low stock threshold must be a number.' })
    .nonnegative('Low stock threshold cannot be negative.'),
  /**
   * Cash counted in the drawer when the shop adopted this system, and the day
   * it was counted.
   *
   * The balance is held as a typed string rather than a number, like every
   * other amount in the app: money goes to the server as a decimal string so
   * two places survive exactly, and coercing through a float here would be the
   * one point where that guarantee is lost. Blank reads as zero.
   *
   * The date is blank when no opening position has been declared, which the
   * form sends as null — the server then counts cash from inception.
   */
  openingCashBalance: moneyInput('Opening cash balance'),
  openingCashDate: z
    .string()
    .refine(
      (value) => value === '' || Date.parse(value) <= Date.now() + 86_400_000,
      'The opening cash date cannot be in the future.',
    ),
  /** Empty string means "no default"; the server stores null. */
  defaultCustomerTypeId: z.string(),
  invoiceNote: z.string().trim().max(300, 'Invoice note must be 300 characters or fewer.'),
  invoiceShowSku: z.boolean(),
  slipPaper: z.enum(['OFF', 'MM80', 'MM58']),
  slipAfterSale: z.boolean(),
  barcodeScanner: z.boolean(),
  onlineMinimumOrder: moneyInput('Smallest order', { required: true }),
});

export type BusinessFormValues = z.infer<typeof businessFormSchema>;
