import { PaymentPartyType } from '@prisma/client';
import { z } from 'zod';
import { documentEncodingSchema, localDateField, optionalText, routeFilterField } from '../../utils/query.js';
import { moneyField } from '../../utils/numeric.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Payment request shapes.
 *
 * A payment is a single, immutable fact: money moved on a date. There is no
 * update or delete — a mistake is corrected with a ledger adjustment, so the
 * history shows both the error and its correction.
 */

/**
 * Payment method is free text with suggested values rather than an enum.
 *
 * "Cash", "Bank" and "Other" are the starting values named in the plan, but a
 * business may settle by cheque, mobile wallet or anything else. Modelling them
 * as a closed set would need a migration every time one is added, and the
 * business already configures its own default in settings.
 */
export const SUGGESTED_PAYMENT_METHODS = ['Cash', 'Bank', 'Other'] as const;

const paymentMethodField = z
  .string(whenMissing('Payment method is required.'))
  .trim()
  .min(2, 'Payment method must be at least 2 characters.')
  .max(30, 'Payment method must be 30 characters or fewer.');

export const createPaymentSchema = z
  .object({
    partyType: z.nativeEnum(PaymentPartyType, {
      error: 'Choose whether this payment is from a customer or to a supplier.',
    }),
    /** Exactly one of these is required, matching `partyType`. */
    customerId: z.string().guid('Choose a valid customer.').optional(),
    supplierId: z.string().guid('Choose a valid supplier.').optional(),

    amount: moneyField('Amount'),
    date: z.coerce.date().optional(),
    /**
     * The method's name. Still required and still free text, so a client that
     * predates the payment-method table keeps working unchanged.
     */
    paymentMethod: paymentMethodField,
    /**
     * The method chosen from the list, when the client offered one.
     *
     * Optional on purpose: sending it is what links the payment to the method
     * table and therefore what lets it count towards cash in hand, but a bare
     * name is still resolved by matching — see `resolvePaymentMethod`.
     */
    paymentMethodId: z.string().guid('Choose a valid payment method.').optional(),
    /**
     * The bank account the money went into or came out of.
     *
     * Optional: a bank payment naming none goes to the default account, and cash
     * must not name one — see `resolveBankAccount`.
     */
    bankAccountId: z.string().guid('Choose an active bank account.').optional(),

    /**
     * The order booker who collected a customer's money, printed on the WhatsApp receipt.
     * Optional: money paid at the shop names nobody. Never inferred by the server: the
     * payment screen suggests the booker of the customer's round, and the person recording
     * it confirms or changes that.
     */
    receivedById: z.string().guid('Choose an active order booker.').optional(),

    /** Cheque number, transfer reference, receipt number — whatever the business uses. */
    reference: optionalText(100, 'Reference'),
    notes: optionalText(500, 'Notes'),

    /**
     * Idempotency key. A retried or double-submitted payment carrying the same
     * value returns the payment already recorded rather than taking the money
     * twice.
     */
    clientRequestId: z.string().guid('That request identifier is not valid.').optional(),
  })
  .refine((value) => Number(value.amount) > 0, {
    path: ['amount'],
    message: 'Amount must be greater than zero.',
  })
  .refine(
    (value) =>
      value.partyType === PaymentPartyType.CUSTOMER ? Boolean(value.customerId) : Boolean(value.supplierId),
    { path: ['partyType'], message: 'Choose who this payment is for.' },
  )
  .refine((value) => !value.date || value.date.getTime() <= Date.now() + 60_000, {
    path: ['date'],
    message: 'The payment date cannot be in the future.',
  })
  .refine((value) => value.partyType === PaymentPartyType.CUSTOMER || !value.receivedById, {
    path: ['receivedById'],
    message: 'Only money from a customer is collected by an order booker.',
  });

/** More rows than this are refused: one sitting's collection, not a whole book, and one transaction. */
export const DEPOSIT_MAX_ROWS = 200;

const depositRowSchema = z
  .object({
    customerId: z.string(whenMissing('Choose a customer.')).guid('Choose a valid customer.'),
    amount: moneyField('Amount'),
    /** Cheque number, transfer reference, receipt number — for this customer's money only. */
    reference: optionalText(100, 'Reference'),
  })
  .refine((row) => Number(row.amount) > 0, {
    path: ['amount'],
    message: 'Amount must be greater than zero.',
  });

/**
 * Money received from many customers in one sitting — a booker handing in what a round
 * collected, a day's receipts entered together.
 *
 * Each row is an ordinary customer payment, and everything the rows have in common
 * (the method, the bank account it went into, the booker who collected it) is said once
 * here, under the same rules as for one payment. There is no date: like receiving one
 * payment, a deposit is recorded as of now.
 */
export const createDepositSchema = z
  .object({
    /**
     * One id per deposit being entered, made by the browser when the page opens. Sending the
     * same deposit twice — a double click, a retry after a dropped connection — returns what
     * the first send recorded rather than taking the money a second time.
     */
    batchId: z.string(whenMissing('A batch id is required.')).guid('That batch id is not valid.'),
    paymentMethod: paymentMethodField,
    paymentMethodId: z.string().guid('Choose a valid payment method.').optional(),
    bankAccountId: z.string().guid('Choose an active bank account.').optional(),
    receivedById: z.string().guid('Choose an active order booker.').optional(),
    rows: z
      .array(depositRowSchema)
      .min(1, 'Add at least one customer.')
      .max(DEPOSIT_MAX_ROWS, `A deposit may hold at most ${DEPOSIT_MAX_ROWS} customers.`),
  })
  // The method is shared, so a customer on two rows is one amount in two boxes: say so
  // rather than record two payments the person probably meant as one.
  .superRefine((value, context) => {
    const seen = new Set<string>();
    value.rows.forEach((row, index) => {
      if (seen.has(row.customerId)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rows', index, 'customerId'],
          message: 'This customer is already in this deposit. Add the two amounts together.',
        });
      }
      seen.add(row.customerId);
    });
  });

/**
 * The bookers a customer payment can be received by. With a customer, the answer also
 * suggests the one who works that customer's round.
 */
export const paymentReceiversQuerySchema = z.object({
  customerId: z.string().guid('That customer is not valid.').optional(),
});

/**
 * What the payment log can be narrowed by, apart from which direction the money
 * went. Shared with the totals band above it so the two are asked the same
 * question: a figure on a card is a sum over exactly the rows the filters select.
 */
const paymentScopeShape = {
  search: z.string().trim().max(100).default(''),
  customerId: z.union([z.string().guid('That customer is not valid.'), z.literal('all')]).default('all'),
  supplierId: z.union([z.string().guid('That supplier is not valid.'), z.literal('all')]).default('all'),
  /**
   * The paying customer's recovery route. Only a customer sits on a round, so
   * choosing one leaves out every payment made to a supplier — they belong to no
   * route, and showing them under one would be wrong.
   */
  areaId: routeFilterField,
  /** Local calendar dates in the business time zone; see `localDateField`. */
  dateFrom: localDateField.optional(),
  dateTo: localDateField.optional(),
};

export const listPaymentsQuerySchema = z.object({
  ...paymentScopeShape,
  partyType: z.union([z.nativeEnum(PaymentPartyType), z.literal('all')]).default('all'),
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(25),
});

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type CreateDepositInput = z.infer<typeof createDepositSchema>;
/**
 * The totals band over the payment log.
 *
 * The log's filters but not its `partyType` or its paging. Which way the money
 * went is what the band breaks down — collected and paid out are cards of their
 * own — so narrowing by it would blank the figure the filter chooses between.
 */
export const paymentStatsQuerySchema = z.object(paymentScopeShape);

/**
 * Exporting the payment log: every filter the log has, plus the format. Built from
 * the log's own shape so an export can never be run against a different set of
 * filters than the table the user is looking at.
 */
export const paymentExportQuerySchema = z
  .object({
    ...paymentScopeShape,
    partyType: z.union([z.nativeEnum(PaymentPartyType), z.literal('all')]).default('all'),
    format: z.enum(['pdf', 'xlsx'], { error: 'Choose pdf or xlsx.' }),
    inline: z
      .enum(['true', 'false', '1', '0'])
      .default('false')
      .transform((value) => value === 'true' || value === '1'),
  })
  .merge(documentEncodingSchema);

export type PaymentExportQuery = z.infer<typeof paymentExportQuerySchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;
export type PaymentStatsQuery = z.infer<typeof paymentStatsQuerySchema>;
export type PaymentReceiversQuery = z.infer<typeof paymentReceiversQuerySchema>;
