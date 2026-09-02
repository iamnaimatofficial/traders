import { z } from 'zod';
import { listQuerySchemaWith, nameField, optionalText } from '../../utils/query.js';
import { moneyField, optionalMoneyField, quantityField } from '../../utils/numeric.js';

/**
 * Products.
 *
 * Note what is absent: there is no stock input here. `Product.currentStock` is a
 * cache maintained exclusively by the stock service in Phase 3, where every
 * movement — including opening stock — is recorded as a `StockTransaction`.
 * Accepting a stock figure at creation would mutate inventory outside that
 * service and leave a quantity with no movement history behind it.
 */

/** SKUs are stored upper-case so the unique constraint is effectively case-insensitive. */
const skuField = z
  .string({ required_error: 'SKU is required.' })
  .trim()
  .min(1, 'SKU is required.')
  .max(64, 'SKU must be 64 characters or fewer.')
  .regex(/^[A-Za-z0-9][A-Za-z0-9._/-]*$/, 'SKU may contain letters, numbers, dots, hyphens, slashes and underscores.')
  .transform((value) => value.toUpperCase());

/** Optional and unique. Blank input becomes `null` so blanks never collide. */
const barcodeField = z
  .string()
  .trim()
  .max(64, 'Barcode must be 64 characters or fewer.')
  .regex(/^[A-Za-z0-9-]*$/, 'Barcode may contain letters, numbers and hyphens only.')
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional();

export const listProductsQuerySchema = listQuerySchemaWith({
  categoryId: z.union([z.string().uuid('That category is not valid.'), z.literal('all')]).default('all'),
});

export const createProductSchema = z.object({
  name: nameField('Product name', { min: 2, max: 150 }),
  sku: skuField,
  barcode: barcodeField,
  categoryId: z.string({ required_error: 'Category is required.' }).uuid('Choose a valid category.'),
  unit: z
    .string({ required_error: 'Unit is required.' })
    .trim()
    .min(1, 'Unit is required.')
    .max(20, 'Unit must be 20 characters or fewer.')
    .default('pcs'),

  purchasePrice: moneyField('Purchase price'),
  sellingPrice: moneyField('Selling price'),
  /** Optional: only meaningful for businesses that price wholesale separately. */
  wholesalePrice: optionalMoneyField('Wholesale price'),

  /** Threshold for the low-stock warning; falls back to the business setting when 0. */
  minimumStock: quantityField('Minimum stock').default('0'),

  description: optionalText(1000, 'Description'),
  active: z.boolean().default(true),
});

export const updateProductSchema = z
  .object({
    name: nameField('Product name', { min: 2, max: 150 }).optional(),
    sku: skuField.optional(),
    barcode: barcodeField,
    categoryId: z.string().uuid('Choose a valid category.').optional(),
    unit: z.string().trim().min(1, 'Unit is required.').max(20, 'Unit must be 20 characters or fewer.').optional(),
    purchasePrice: moneyField('Purchase price').optional(),
    sellingPrice: moneyField('Selling price').optional(),
    wholesalePrice: optionalMoneyField('Wholesale price'),
    minimumStock: quantityField('Minimum stock').optional(),
    description: optionalText(1000, 'Description'),
    active: z.boolean().optional(),
  })
  .refine((value) => Object.keys(value).length > 0, { message: 'No changes were supplied.' });

export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
