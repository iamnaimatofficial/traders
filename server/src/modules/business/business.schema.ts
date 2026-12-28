import { SlipPaper } from '@prisma/client';
import { z } from 'zod';
import { moneyField } from '../../utils/numeric.js';
import { whenMissing, whenWrongType } from '../../utils/zod-messages.js';

/** The letterhead prints every stored number, so the list is capped. */
export const PHONE_LIMIT = 4;

/** Trims a string and converts blank input to `null` so optional text columns stay clean. */
const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional();

export const updateBusinessSchema = z.object({
  name: z
    .string(whenMissing('Business name is required.'))
    .trim()
    .min(2, 'Business name must be at least 2 characters.')
    .max(150, 'Business name must be 150 characters or fewer.'),
  address: optionalText(500, 'Address'),

  /**
   * Contact numbers for the letterhead, in print order.
   *
   * Capped at four: the invoice prints the whole list, and a letterhead that
   * grows without limit pushes the items grid off the page. Blank rows are
   * dropped rather than rejected, so a half-filled row left behind in the
   * settings form does not block a save; a row with a name but no number is a
   * mistake worth reporting, and is rejected.
   */
  phones: z
    .array(
      z.object({
        label: optionalText(40, 'Phone name'),
        number: z
          .string(whenMissing('Phone number is required.'))
          .trim()
          .max(50, 'Phone number must be 50 characters or fewer.'),
      }),
    )
    .max(PHONE_LIMIT, `Store at most ${PHONE_LIMIT} phone numbers.`)
    .optional()
    .transform((rows) => (rows ?? []).filter((row) => row.number.length > 0 || row.label !== null))
    .superRefine((rows, ctx) => {
      rows.forEach((row, index) => {
        if (row.number.length === 0) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, 'number'],
            message: 'Enter a phone number, or clear the name to drop this row.',
          });
        }
      });
    }),

  // Used to build invoice numbers in Phase 4. Restricted to characters that are
  // safe in a document reference and in a filename.
  invoicePrefix: z
    .string(whenMissing('Invoice prefix is required.'))
    .trim()
    .min(1, 'Invoice prefix is required.')
    .max(12, 'Invoice prefix must be 12 characters or fewer.')
    .regex(/^[A-Za-z0-9-/]+$/, 'Invoice prefix may contain letters, numbers, hyphens and slashes only.'),

  currency: z
    .string(whenMissing('Currency is required.'))
    .trim()
    .min(1, 'Currency is required.')
    .max(8, 'Currency must be 8 characters or fewer.'),

  // Nullable rather than defaulted: customer types are configurable data, so
  // there is no hardcoded fallback type in business logic.
  defaultCustomerTypeId: z.string().guid('Choose a valid customer type.').nullable().optional(),

  /**
   * IANA zone the shop trades in. Validated against the runtime's own zone
   * database rather than a hand-maintained list, so it cannot drift.
   */
  timezone: z
    .string(whenMissing('Time zone is required.'))
    .trim()
    .min(1, 'Time zone is required.')
    .max(64, 'Time zone must be 64 characters or fewer.'),

  defaultPaymentMethod: z
    .string(whenMissing('Default payment method is required.'))
    .trim()
    .min(2, 'Default payment method must be at least 2 characters.')
    .max(30, 'Default payment method must be 30 characters or fewer.'),

  lowStockThreshold: z.coerce
    .number(whenWrongType('Low stock threshold must be a number.'))
    .nonnegative('Low stock threshold cannot be negative.')
    .max(1_000_000, 'Low stock threshold is unrealistically large.'),

  /**
   * Cash already in the drawer when this system was adopted, and the day that
   * was true.
   *
   * Both optional, and absent means "leave as is" — this is a whole-record PUT,
   * so a client built before these fields existed must not silently reset them
   * to zero. Money, so a decimal string like every other amount.
   */
  openingCashBalance: moneyField('Opening cash balance').optional(),
  /**
   * Refused in the future: cash cannot have been counted on a day that has not
   * happened, and a forward date would exclude every movement recorded so far
   * and read as an empty till.
   *
   * Nullable as well as optional, and the two mean different things. Absent is
   * "leave it as it is"; an explicit null withdraws the opening position, so
   * the balance goes back to counting every movement on record. Without the
   * null a date once saved could never be taken back, and it would keep hiding
   * everything before it from the cash figures.
   */
  openingCashDate: z.coerce
    .date()
    .refine((value) => value.getTime() <= Date.now() + 86_400_000, 'The opening cash date cannot be in the future.')
    .nullable()
    .optional(),

  /**
   * Whether the invoice prints each line’s SKU beside the product name.
   *
   * Not coerced. `z.coerce.boolean()` would read the string "false" as true,
   * which is exactly the value an HTML form would send for an unticked box.
   *
   * Optional, and absent means "leave it as it is" rather than "turn it on".
   * This is a whole-record PUT, so a client built before the field existed sends
   * a body without it; rejecting that would stop it saving anything, and
   * defaulting it would silently switch codes back on for a shop that had turned
   * them off. Neither is a thing the save was asked to do.
   */
  invoiceShowSku: z.boolean(whenWrongType('Choose whether to print SKUs.')).optional(),

  /** The smallest order the online shop takes; 0 is no limit. Optional for the same reason as `invoiceShowSku`. */
  onlineMinimumOrder: moneyField('Smallest order').optional(),

  /** Standing note printed beneath the items on every invoice. Blank prints none. */
  invoiceNote: optionalText(300, 'Invoice note'),

  /**
   * The roll in the counter's thermal printer, or OFF for none. Optional for the same
   * reason as `invoiceShowSku`: absent leaves it as it is.
   */
  slipPaper: z.nativeEnum(SlipPaper, { error: 'Choose Off, 80 mm or 58 mm.' }).optional(),
  /** Whether saving a sale opens its slip, ready to print. Absent leaves it as it is. */
  slipAfterSale: z.boolean(whenWrongType('Choose whether a slip opens after each sale.')).optional(),
  /**
   * Whether New sale shows the scan box for a barcode scanner. Optional for the same
   * reason as `invoiceShowSku`: absent leaves it as it is.
   */
  barcodeScanner: z.boolean(whenWrongType('Choose whether New sale shows the scan box.')).optional(),
});

export type UpdateBusinessInput = z.infer<typeof updateBusinessSchema>;
