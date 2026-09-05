import { StockDirection, StockMovementType } from '@prisma/client';
import { z } from 'zod';
import { listQuerySchemaWith, optionalText } from '../../utils/query.js';
import { quantityField } from '../../utils/numeric.js';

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
    productId: z.string({ required_error: 'Product is required.' }).uuid('Choose a valid product.'),
    movementType: z.enum(MANUAL_MOVEMENT_TYPES, {
      errorMap: () => ({ message: 'Choose a movement type. Sales and reversals are recorded by invoices, not here.' }),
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
    unitId: z.string().uuid('Choose a valid unit.').optional(),
    quantity: quantityField('Quantity'),
    notes: optionalText(500, 'Notes'),
  })
  .refine(
    (value) => FIXED_DIRECTIONS[value.movementType] !== null || value.direction !== undefined,
    { path: ['direction'], message: 'Choose whether this adjustment increases or decreases stock.' },
  )
  .refine((value) => Number(value.quantity) > 0, {
    path: ['quantity'],
    message: 'Quantity must be greater than zero.',
  });

export const listStockQuerySchema = listQuerySchemaWith({
  categoryId: z.union([z.string().uuid('That category is not valid.'), z.literal('all')]).default('all'),
  stockStatus: z.enum(['IN_STOCK', 'LOW_STOCK', 'OUT_OF_STOCK', 'all']).default('all'),
});

export const listMovementsQuerySchema = z.object({
  productId: z.union([z.string().uuid('That product is not valid.'), z.literal('all')]).default('all'),
  movementType: z.union([z.nativeEnum(StockMovementType), z.literal('all')]).default('all'),
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(25),
});

export type CreateMovementInput = z.infer<typeof createMovementSchema>;
export type ListStockQuery = z.infer<typeof listStockQuerySchema>;
export type ListMovementsQuery = z.infer<typeof listMovementsQuerySchema>;
