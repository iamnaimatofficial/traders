import { InvoiceStatus, LineDiscountType } from '@prisma/client';
import { z } from 'zod';
import {
  documentEncodingSchema,
  hasAnyChange,
  listQuerySchemaWith,
  localDateField,
  optionalText,
  routeFilterField,
} from '../../utils/query.js';
import { moneyField, quantityField } from '../../utils/numeric.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Invoice request shapes.
 *
 * Prices and quantities arrive from the browser because an operator may
 * negotiate a price at the counter, but nothing derived from them is trusted:
 * the service recomputes every total from these figures and ignores any totals
 * the client sends.
 */

export const invoiceItemSchema = z.object({
  productId: z.string(whenMissing('Product is required.')).guid('Choose a valid product.'),
  /** The selling unit. Omitted means the product's base unit. */
  unitId: z.string().guid('Choose a valid unit.').optional(),
  /** In the selling unit. */
  quantity: quantityField('Quantity'),
  /** Unit price at the moment of sale, per selling unit; snapshotted onto the invoice item. */
  unitPrice: moneyField('Price'),
  /** Line discount: a percentage of the line subtotal, or a fixed amount. */
  discountType: z.nativeEnum(LineDiscountType).default(LineDiscountType.AMOUNT),
  discountValue: moneyField('Discount').default('0'),
});

/** One line per product *and* unit: a carton and a piece of the same product are different lines. */
const lineKey = (item: { productId: string; unitId?: string }) => `${item.productId}:${item.unitId ?? 'base'}`;

const invoiceBody = z
  .object({
    customerId: z.string(whenMissing('Customer is required.')).guid('Choose a valid customer.'),

    /**
     * Optional; defaults to now. Backdating is allowed because stock is often
     * written up after the fact, but a future date is refused — it would place
     * a sale in a reporting period that has not happened.
     */
    date: z.coerce.date().optional(),

    /**
     * Save as a draft instead of posting the sale.
     *
     * A draft writes the invoice and its lines and nothing else: no stock
     * movement, no ledger entry, no payment. It is the "park this bill" case —
     * the counter is busy, or the order is still being read out over the phone.
     * The sale commits later, through `POST /api/invoices/:id/post`.
     */
    draft: z.boolean().default(false),

    items: z.array(invoiceItemSchema).max(200, 'An invoice may hold at most 200 items.'),

    discount: moneyField('Discount').default('0'),
    paidAmount: moneyField('Paid amount').default('0'),

    /** Only meaningful when money changed hands; defaults to the business setting. */
    paymentMethod: z
      .string()
      .trim()
      .min(2, 'Payment method must be at least 2 characters.')
      .max(30, 'Payment method must be 30 characters or fewer.')
      .optional(),

    /**
     * The bank account a non-cash payment went into; see `resolveBankAccount`.
     *
     * Read only when the sale is posted outright. A draft carries no account, so
     * posting one later always falls back to the default.
     */
    bankAccountId: z.string().guid('Choose an active bank account.').optional(),

    notes: optionalText(1000, 'Notes'),

    /**
     * The order booker credited with the sale.
     *
     * Optional, because most sales are not booked on a round. When the person
     * posting the invoice is themselves an order booker, omitting it credits
     * them; a back-office user raising an invoice for an order taken in the
     * field names the booker explicitly. The service checks the user really can
     * book orders — the id alone proves nothing.
     */
    orderBookerId: z.string().guid('Choose a valid order booker.').optional(),

    /**
     * Idempotency key. The browser generates one per invoice being drafted, so a
     * retry or a double submit returns the invoice already posted rather than
     * selling the same stock twice.
     */
    clientRequestId: z.string().guid('That request identifier is not valid.').optional(),
  });

type InvoiceBody = z.infer<typeof invoiceBody>;

/**
 * The rules that hold for any invoice body, whether it is being posted now or
 * saved as a draft to be posted later.
 *
 * Shared as a function rather than copied so the two endpoints cannot drift:
 * a draft that passed a weaker check here would simply fail at post time, which
 * is the worst moment to discover it — the customer is at the counter and the
 * bill they were shown is not one the system will accept.
 */
function withInvoiceRules<S extends z.ZodType<InvoiceBody>>(schema: S) {
  return schema
    .refine((value: InvoiceBody) => value.draft || value.items.length >= 1, {
      path: ['items'],
      /**
       * A posted sale must have something on it; a draft need not.
       *
       * An empty draft is the normal starting point — the customer is chosen
       * and the lines are still being read out — so refusing to save one would
       * defeat the feature. The requirement is not dropped, only moved to the
       * transition that matters: posting re-checks it and refuses an empty
       * invoice.
       */
      message: 'Add at least one item to the invoice.',
    })
    .refine((value: InvoiceBody) => value.items.every((item) => Number(item.quantity) > 0), {
      path: ['items'],
      message: 'Every item must have a quantity greater than zero.',
    })
    .refine((value: InvoiceBody) => new Set(value.items.map(lineKey)).size === value.items.length, {
      path: ['items'],
      message: 'Each product and unit may appear only once on an invoice. Combine the duplicate lines.',
    })
    .refine((value: InvoiceBody) => !value.date || value.date.getTime() <= Date.now() + 60_000, {
      path: ['date'],
      message: 'The invoice date cannot be in the future.',
    });
}

export const createInvoiceSchema = withInvoiceRules(invoiceBody);

/**
 * Replacing a draft's contents.
 *
 * The whole body is sent, not a patch: the lines are a set, and a partial update
 * of a set is ambiguous — a missing `items` would mean both "leave them alone"
 * and "remove them all". `draft` is pinned true because this endpoint only ever
 * writes a draft; committing one is `POST /:id/post`, a separate action with a
 * separate permission check. `clientRequestId` is accepted and ignored: the
 * draft already exists, so there is no second sale for it to guard against.
 */
export const replaceDraftSchema = withInvoiceRules(
  invoiceBody.extend({ draft: z.literal(true).default(true) }),
);

/**
 * Editing is deliberately limited to fields with no financial or stock effect.
 *
 * Changing items, prices, discount or payment would have to unwind stock
 * movements and ledger entries that other records already reference. The safe
 * route is to cancel the invoice — which posts explicit reversals — and issue a
 * new one.
 */
export const updateInvoiceSchema = z
  .object({
    notes: optionalText(1000, 'Notes'),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export const cancelInvoiceSchema = z.object({
  reason: optionalText(500, 'Reason'),
});

/**
 * `?download=true` asks for the PDF as an attachment; the default previews it
 * inline. An explicit pair of literals rather than `z.coerce.boolean()`, which
 * would read the string "false" as true.
 */
export const invoicePdfQuerySchema = documentEncodingSchema.extend({
  download: z
    .union([z.literal('true'), z.literal('false')])
    .optional()
    .transform((value) => value === 'true'),
});

/**
 * The thermal slip: the PDF's options, and which roll to print on. Without one, the roll set in
 * Business settings; with thermal printing off there, the common 80 mm.
 */
export const invoiceSlipQuerySchema = invoicePdfQuerySchema.extend({
  paper: z
    .enum(['80', '58'], { error: 'Choose an 80 mm or a 58 mm roll.' })
    .optional()
    .transform((value) => (value === undefined ? undefined : (Number(value) as 80 | 58))),
});

/**
 * What a sales screen can be narrowed by, apart from the lifecycle status.
 *
 * Shared between the list and the figures above it, so the two cannot be asked
 * different questions: the band of totals describes exactly the rows the filters
 * select, and a filter added here reaches both or neither.
 */
const invoiceScopeShape = {
  customerId: z.union([z.string().guid('That customer is not valid.'), z.literal('all')]).default('all'),
  /**
   * The customer's recovery route. An invoice has no route of its own — a sale is
   * booked against a customer, and the customer is what sits on a round — so this
   * is the route the customer is on now.
   */
  areaId: routeFilterField,
  /**
   * Inclusive date range over the invoice date, not the creation timestamp. Both
   * ends are local calendar dates in the business time zone; see `localDateField`.
   */
  dateFrom: localDateField.optional(),
  dateTo: localDateField.optional(),
};

export const listInvoicesQuerySchema = listQuerySchemaWith({
  ...invoiceScopeShape,
  invoiceStatus: z.union([z.nativeEnum(InvoiceStatus), z.literal('all')]).default('all'),
});

/**
 * The totals band over a sales list.
 *
 * Takes the list's filters but not its `invoiceStatus` or its paging. The status
 * is what the band breaks down — posted sales, cancelled and draft counts are
 * cards of their own — so narrowing by it would blank the very figures the
 * filter is a way of choosing between.
 */
export const invoiceStatsQuerySchema = z.object({
  search: z.string().trim().max(100, 'Search term is too long.').default(''),
  ...invoiceScopeShape,
});

export type InvoiceItemInput = z.infer<typeof invoiceItemSchema>;
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
export type ReplaceDraftInput = z.infer<typeof replaceDraftSchema>;
export type UpdateInvoiceInput = z.infer<typeof updateInvoiceSchema>;
export type CancelInvoiceInput = z.infer<typeof cancelInvoiceSchema>;
export type InvoicePdfQuery = z.infer<typeof invoicePdfQuerySchema>;
export type ListInvoicesQuery = z.infer<typeof listInvoicesQuerySchema>;
export type InvoiceStatsQuery = z.infer<typeof invoiceStatsQuerySchema>;
