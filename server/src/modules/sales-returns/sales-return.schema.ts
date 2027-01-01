import { ReturnReason, SalesReturnStatus } from '@prisma/client';
import { z } from 'zod';
import { moneyField, quantityField } from '../../utils/numeric.js';
import { listQuerySchemaWith, localDateField, optionalText } from '../../utils/query.js';
import { whenMissing } from '../../utils/zod-messages.js';

const itemSchema = z.object({
  productId: z.string(whenMissing('Product is required.')).guid('Choose a valid product.'),
  /** The selling unit. Omitted means the product's base unit. */
  unitId: z.string().guid('Choose a valid unit.').optional(),
  quantity: quantityField('Quantity').refine((value) => Number(value) > 0, 'Quantity must be greater than zero.'),
  /** Only when someone typed a price. Otherwise it is what this customer last paid. */
  unitPrice: moneyField('Price').optional(),
  /** The sale line it came from, when it was brought in from a bill. */
  invoiceItemId: z.string().guid('That bill item is not valid.').optional(),
  reason: z.nativeEnum(ReturnReason, { error: 'Choose why it was returned.' }),
  /** True puts it back on the shelf; false writes it off. */
  restock: z.boolean(whenMissing('Choose Stock or Loss.')),
});

export const createSalesReturnSchema = z
  .object({
    customerId: z.string(whenMissing('Customer is required.')).guid('Choose a valid customer.'),
    items: z.array(itemSchema).min(1, 'Add at least one item.').max(200, 'A return may hold at most 200 items.'),
    /** The part handed over in cash. The rest comes off the customer's balance. */
    cashPaid: moneyField('Cash given').default('0'),
    /**
     * The total on the screen when Save was pressed. Refused when the server works out a
     * different one, so nobody agrees to one figure with a customer and saves another.
     */
    total: moneyField('Return total'),
    notes: optionalText(500, 'Notes'),
    /** Made by the browser, so a save sent twice is one return. */
    clientRequestId: z.string(whenMissing('A request identifier is required.')).guid('That request identifier is not valid.'),
  })
  .refine((value) => value.notes || value.items.every((item) => item.reason !== ReturnReason.OTHER), {
    path: ['notes'],
    message: 'You chose Other, so write the reason in the notes.',
  });

export const cancelSalesReturnSchema = z.object({
  reason: z
    .string(whenMissing('Write why you are cancelling it.'))
    .trim()
    .min(1, 'Write why you are cancelling it.')
    .max(500, 'Reason must be 500 characters or fewer.'),
});

const range = { dateFrom: localDateField.optional(), dateTo: localDateField.optional() };

export const listSalesReturnsQuerySchema = listQuerySchemaWith({
  ...range,
  reason: z.union([z.nativeEnum(ReturnReason), z.literal('all')]).default('all'),
  returnStatus: z.union([z.nativeEnum(SalesReturnStatus), z.literal('all')]).default('all'),
});

export const salesReturnStatsQuerySchema = z.object(range);

export const returnableBillsQuerySchema = z.object({
  customerId: z.string().guid('That customer is not valid.').optional(),
  search: z.string().trim().max(100, 'Search term is too long.').default(''),
});

export type CreateSalesReturnInput = z.infer<typeof createSalesReturnSchema>;
export type ListSalesReturnsQuery = z.infer<typeof listSalesReturnsQuerySchema>;
export type SalesReturnStatsQuery = z.infer<typeof salesReturnStatsQuerySchema>;
export type ReturnableBillsQuery = z.infer<typeof returnableBillsQuerySchema>;
