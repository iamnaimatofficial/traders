import { StockDirection, StockMovementType } from '@prisma/client';
import { z } from 'zod';
import { listQuerySchemaWith, optionalText } from '../../utils/query.js';
import { optionalMoneyField, quantityField } from '../../utils/numeric.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Stock request shapes.
 *
 * Only a subset of movement types may be posted by a person. `SALE` and
 * `REVERSAL` are produced by the invoice service in Phase 4 and are rejected
 * here, so a hand-crafted request can never fabricate a sale that no invoice
 * accounts for.
 */
export const MANUAL_MOVEMENT_TYPES = [
  StockMovementType.OPENING,
  StockMovementType.ENTRY,
  StockMovementType.RETURN,
  StockMovementType.ADJUSTMENT,
] as const;

export type ManualMovementType = (typeof MANUAL_MOVEMENT_TYPES)[number];

/**
 * Direction is fixed by the movement type, except for adjustments.
 *
 * A stock count can find a shortfall or a surplus, so `ADJUSTMENT` is the one
 * manual type that may go either way. The others have exactly one sensible
 * direction and the server assigns it rather than trusting the client.
 */
export const FIXED_DIRECTIONS: Record<ManualMovementType, StockDirection | null> = {
  [StockMovementType.OPENING]: StockDirection.IN,
  [StockMovementType.ENTRY]: StockDirection.IN,
  [StockMovementType.RETURN]: StockDirection.IN,
  [StockMovementType.ADJUSTMENT]: null,
};

export const createMovementSchema = z
  .object({
    productId: z.string(whenMissing('Product is required.')).guid('Choose a valid product.'),
    movementType: z.enum(MANUAL_MOVEMENT_TYPES, {
      error: 'Choose a movement type. Sales and reversals are recorded by invoices, not here.',
    }),
    /** Required for adjustments; ignored for the types with a fixed direction. */
    direction: z.nativeEnum(StockDirection).optional(),
    /**
     * Which of the product's units the quantity is counted in.
     *
     * Omitted means the base unit, which is what every movement was before this
     * existed. Only the id travels: the conversion is read from the product
     * server-side, so a request cannot decide what a carton is worth.
     */
    unitId: z.string().guid('Choose a valid unit.').optional(),
    quantity: quantityField('Quantity'),
    /**
     * What one unit of this entry cost, counted in the unit the quantity is in —
     * a price per carton when cartons were received. Makes the entry a purchase.
     *
     * Optional: an entry with no cost is a plain stock entry, exactly as before.
     * Blank and null both mean "not given", so a form that sends an empty box
     * is not an error.
     */
    unitCost: optionalMoneyField('Cost'),
    /**
     * Who it was bought from. Naming a supplier posts the total to what the shop
     * owes them, so it needs a cost to post — see the refinement below.
     */
    supplierId: z.string().guid('Choose a valid supplier.').optional(),
    notes: optionalText(500, 'Notes'),
  })
  .refine(
    (value) => FIXED_DIRECTIONS[value.movementType] !== null || value.direction !== undefined,
    { path: ['direction'], message: 'Choose whether this adjustment increases or decreases stock.' },
  )
  .refine((value) => Number(value.quantity) > 0, {
    path: ['quantity'],
    message: 'Quantity must be greater than zero.',
  })
  // A cost or a supplier belongs to goods *bought*. On an adjustment, a return or
  // an opening balance it would put a price on stock that was never purchased,
  // and move the product's cost price on the strength of it.
  .refine(
    (value) => value.movementType === StockMovementType.ENTRY || (!value.unitCost && !value.supplierId),
    { path: ['unitCost'], message: 'A cost or supplier can only be recorded on a stock entry.' },
  )
  .refine((value) => !value.unitCost || Number(value.unitCost) > 0, {
    path: ['unitCost'],
    message: 'Cost must be greater than zero. Leave it blank if you do not want to record one.',
  })
  // A supplier with no cost would have nothing to post to their balance.
  .refine((value) => !value.supplierId || Boolean(value.unitCost), {
    path: ['unitCost'],
    message: 'Enter what it cost, so the amount can be added to what you owe this supplier.',
  });

/** More lines than this are refused: one delivery, not a whole catalogue, and one transaction. */
export const BULK_ENTRY_MAX_LINES = 200;

const bulkLineSchema = z
  .object({
    productId: z.string(whenMissing('Product is required.')).guid('Choose a valid product.'),
    /** Omitted means the product's base unit; the server decides what any other unit is worth. */
    unitId: z.string().guid('Choose a valid unit.').optional(),
    quantity: quantityField('Quantity'),
    /** What one unit cost, counted in the unit the quantity is in. Blank for stock that simply turned up. */
    unitCost: optionalMoneyField('Cost'),
  })
  .refine((line) => Number(line.quantity) > 0, { path: ['quantity'], message: 'Quantity must be greater than zero.' })
  .refine((line) => !line.unitCost || Number(line.unitCost) > 0, {
    path: ['unitCost'],
    message: 'Cost must be greater than zero. Leave it blank if you do not want to record one.',
  });

/**
 * Stock received for many products at once — a delivery, a supplier's invoice.
 *
 * Only stock *entries*: the other manual movements (opening stock, returns,
 * adjustments) are one-product corrections with rules of their own, and are done
 * one at a time. Everything else about an entry is as it is for one product: a
 * cost makes a line a purchase, a supplier is owed the total of the costed lines.
 */
export const createBulkEntrySchema = z
  .object({
    /**
     * One id per delivery being entered, made by the browser when the form opens.
     * Sending the same delivery twice — a double click, a retry after a dropped
     * connection — returns what the first send did rather than receiving the
     * goods a second time.
     */
    batchId: z.string(whenMissing('A batch id is required.')).guid('That batch id is not valid.'),
    supplierId: z.string().guid('Choose a valid supplier.').optional(),
    /** Written on every movement in the delivery, e.g. the supplier's invoice number. */
    notes: optionalText(500, 'Notes'),
    lines: z
      .array(bulkLineSchema)
      .min(1, 'Add at least one product.')
      .max(BULK_ENTRY_MAX_LINES, `A delivery may hold at most ${BULK_ENTRY_MAX_LINES} lines.`),
  })
  // A supplier is owed the cost of what they supplied, so a line with no cost has
  // nothing to post to their balance.
  .superRefine((value, context) => {
    if (!value.supplierId) return;
    value.lines.forEach((line, index) => {
      if (!line.unitCost) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lines', index, 'unitCost'],
          message: 'Enter what it cost, so the amount can be added to what you owe this supplier.',
        });
      }
    });
  });

export const listStockQuerySchema = listQuerySchemaWith({
  categoryId: z.union([z.string().guid('That category is not valid.'), z.literal('all')]).default('all'),
  stockStatus: z.enum(['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK', 'all']).default('all'),
});

export const listMovementsQuerySchema = z.object({
  productId: z.union([z.string().guid('That product is not valid.'), z.literal('all')]).default('all'),
  movementType: z.union([z.nativeEnum(StockMovementType), z.literal('all')]).default('all'),
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(25),
});

export type CreateMovementInput = z.infer<typeof createMovementSchema>;
export type CreateBulkEntryInput = z.infer<typeof createBulkEntrySchema>;
export type ListStockQuery = z.infer<typeof listStockQuerySchema>;
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;
