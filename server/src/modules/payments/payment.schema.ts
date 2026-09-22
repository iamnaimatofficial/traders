import { PaymentPartyType } from '@prisma/client';
import { z } from 'zod';
import { optionalText } from '../../utils/query.js';
import { moneyField } from '../../utils/numeric.js';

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
  .string({ required_error: 'Payment method is required.' })
  .trim()
  .min(2, 'Payment method must be at least 2 characters.')
  .max(30, 'Payment method must be 30 characters or fewer.');

export const createPaymentSchema = z
  .object({
    partyType: z.nativeEnum(PaymentPartyType, {
      errorMap: () => ({ message: 'Choose whether this payment is from a customer or to a supplier.' }),
    }),
    /** Exactly one of these is required, matching `partyType`. */
    customerId: z.string().uuid('Choose a valid customer.').optional(),
    supplierId: z.string().uuid('Choose a valid supplier.').optional(),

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
    paymentMethodId: z.string().uuid('Choose a valid payment method.').optional(),

    /** Cheque number, transfer reference, receipt number — whatever the business uses. */
    reference: optionalText(100, 'Reference'),
    notes: optionalText(500, 'Notes'),

    /**
     * Idempotency key. A retried or double-submitted payment carrying the same
     * value returns the payment already recorded rather than taking the money
     * twice.
     */
    clientRequestId: z.string().uuid('That request identifier is not valid.').optional(),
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
  });

export const listPaymentsQuerySchema = z.object({
  search: z.string().trim().max(100).default(''),
  partyType: z.union([z.nativeEnum(PaymentPartyType), z.literal('all')]).default('all'),
  customerId: z.union([z.string().uuid('That customer is not valid.'), z.literal('all')]).default('all'),
  supplierId: z.union([z.string().uuid('That supplier is not valid.'), z.literal('all')]).default('all'),
  dateFrom: z.coerce.date().optional(),
  dateTo: z.coerce.date().optional(),
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(25),
});

export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type ListPaymentsQuery = z.infer<typeof listPaymentsQuerySchema>;
