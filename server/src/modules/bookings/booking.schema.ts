import { OrderStep } from '@prisma/client';
import { z } from 'zod';
import { invoiceItemSchema } from '../invoices/invoice.schema.js';
import { moneyField } from '../../utils/numeric.js';
import { localDateField, nameField, optionalText, pageSizeField } from '../../utils/query.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Order booking request shapes.
 *
 * A booking's lines are invoice lines: what is approved is what was booked, so
 * the two share one definition of a line rather than two that could drift.
 */

const lineKey = (item: { productId: string; unitId?: string }) => `${item.productId}:${item.unitId ?? 'base'}`;

const itemsSchema = z
  .array(invoiceItemSchema)
  .min(1, 'Add at least one item to the order.')
  .max(200, 'An order may hold at most 200 items.')
  .refine((items) => items.every((item) => Number(item.quantity) > 0), {
    message: 'Every item must have a quantity greater than zero.',
  })
  .refine((items) => new Set(items.map(lineKey)).size === items.length, {
    message: 'Each product and unit may appear only once. Combine the duplicate lines.',
  });

/** A shop the booker wants opened. The office checks it before it becomes a customer. */
const newCustomerSchema = z.object({
  name: nameField('Customer name'),
  phone: optionalText(50, 'Phone number'),
  address: optionalText(500, 'Address'),
  areaId: z.string().guid('Choose a valid area.').nullable().optional(),
});

export const createBookingSchema = z
  .object({
    /** One per order, made on the device, so sending it twice books it once. */
    clientRequestId: z.string().guid('That request identifier is not valid.'),
    customerId: z.string().guid('Choose a valid customer.').optional(),
    newCustomer: newCustomerSchema.optional(),
    items: itemsSchema,
    discount: moneyField('Discount').default('0'),
    /** Cash the booker took at the shop. A note for the office; it is checked against the total when priced. */
    cashReceived: moneyField('Cash received').default('0'),
    notes: optionalText(1000, 'Notes'),
    /** When the order was taken, which for an order taken offline is not when it arrives. */
    bookedAt: z.coerce.date().optional(),
  })
  .refine((value) => Boolean(value.customerId) !== Boolean(value.newCustomer), {
    path: ['customerId'],
    message: 'Choose a customer, or enter the new customer’s details.',
  });

/** The `updatedAt` of the order the sender was looking at. */
const seenVersion = z.string().datetime().optional();

export const updateBookingSchema = z
  .object({
    expectedUpdatedAt: seenVersion,
    customerId: z.string().guid('Choose a valid customer.').optional(),
    /** The shop the booker described, changed or put in place of a customer on file. */
    newCustomer: newCustomerSchema.optional(),
    items: itemsSchema.optional(),
    discount: moneyField('Discount').optional(),
    cashReceived: moneyField('Cash received').optional(),
    notes: optionalText(1000, 'Notes'),
    /** `null` credits no booker, for when the one who took the order can no longer be credited. */
    bookerId: z.string().guid('Choose a valid order booker.').nullable().optional(),
  })
  .refine(({ expectedUpdatedAt: _, ...changes }) => Object.values(changes).some((entry) => entry !== undefined), {
    message: 'Nothing to change.',
  })
  .refine((value) => !(value.customerId && value.newCustomer), {
    path: ['customerId'],
    message: 'Choose a customer, or enter the new customer’s details, not both.',
  });

export const approveBookingSchema = z
  .object({
    mode: z.enum(['confirm', 'draft']),
    expectedUpdatedAt: seenVersion,
    paidAmount: moneyField('Paid amount').default('0'),
    paymentMethod: z.string().trim().min(2).max(30).optional(),
    bankAccountId: z.string().guid('Choose an active bank account.').optional(),
  })
  .refine((value) => value.mode === 'confirm' || Number(value.paidAmount) === 0, {
    path: ['paidAmount'],
    // A draft has nowhere to keep how the money was paid, so it takes none.
    message: 'A draft takes no payment. Confirm the sale to record money received.',
  });

export const rejectBookingSchema = z.object({
  reason: z
    .string(whenMissing('Say why the order is rejected.'))
    .trim()
    .min(2, 'Say why the order is rejected.')
    .max(300, 'Reason must be 300 characters or fewer.'),
});

/** `null` is back to Confirmed. */
export const orderStepSchema = z.object({ step: z.enum(OrderStep, { error: 'Choose a step.' }).nullable() });

/** A day of the shop's calendar, as `YYYY-MM-DD`: one that exists, not just one that is shaped like a date. */
const shopDayField = localDateField.refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
}, 'Choose a real date.');

export const listBookingsQuerySchema = z.object({
  status: z.enum(['waiting', 'all']).default('all'),
  /** `mine` for the order page: a reviewer who also books sees only their own there. */
  whose: z.enum(['mine', 'everyone']).default('everyone'),
  /** Where the order came from: taken by a booker, or placed by the customer in the online shop. */
  source: z.enum(['all', 'booker', 'online']).default('all'),
  /** Only the orders taken on this day of the shop. Left out, every day. */
  date: shopDayField.optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: pageSizeField(100),
});

/** One day's figures. The day is the shop's; left out it is today. */
export const bookingSummaryQuerySchema = z.object({
  whose: z.enum(['mine', 'everyone']).default('mine'),
  date: shopDayField.optional(),
});

export type CreateBookingInput = z.infer<typeof createBookingSchema>;
export type UpdateBookingInput = z.infer<typeof updateBookingSchema>;
export type ApproveBookingInput = z.infer<typeof approveBookingSchema>;
export type ListBookingsQuery = z.infer<typeof listBookingsQuerySchema>;
export type BookingSummaryQuery = z.infer<typeof bookingSummaryQuerySchema>;
