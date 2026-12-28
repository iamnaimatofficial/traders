import { z } from 'zod';
import {
  PICKER_PAGE_SIZE,
  documentEncodingSchema,
  hasAnyChange,
  listQuerySchema,
  listQuerySchemaWith,
  nameField,
  optionalText,
  pageSizeField,
} from '../../utils/query.js';
import { moneyField, optionalMoneyField, quantityField } from '../../utils/numeric.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Products.
 *
 * Note what is absent: there is no stock input here. `Product.currentStock` is a
 * cache maintained exclusively by the stock service in Phase 3, where every
 * movement — including opening stock — is recorded as a `StockTransaction`.
 * Accepting a stock figure at creation would mutate inventory outside that
 * service and leave a quantity with no movement history behind it.
 *
 * Units: a product has one base unit — what stock is counted in and what its
 * own prices are per — and may sell in further units, each with a conversion
 * to the base, its own prices and an optional barcode. The base unit may be
 * given by id or by name (`unit: "ctn"`), so older clients and the seed keep
 * working; either way it must exist in Settings.
 */

/** SKUs are stored upper-case so the unique constraint is effectively case-insensitive. */
const skuField = z
  .string(whenMissing('SKU is required.'))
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

const unitNameField = z
  .string()
  .trim()
  .min(1, 'Unit is required.')
  .max(20, 'Unit must be 20 characters or fewer.')
  .optional();

export const productUnitSchema = z.object({
  unitId: z.string(whenMissing('Unit is required.')).guid('Choose a valid unit.'),
  /** Base units in one of this unit, e.g. 24 for a carton of 24 pieces. */
  conversion: quantityField('Conversion'),
  sellingPrice: moneyField('Selling price'),
  wholesalePrice: optionalMoneyField('Wholesale price'),
  barcode: barcodeField,
});

const unitsField = z
  .array(productUnitSchema)
  .max(10, 'A product may have at most 10 selling units.')
  .refine((units) => new Set(units.map((unit) => unit.unitId)).size === units.length, {
    message: 'Each unit may appear only once on a product.',
  })
  .refine((units) => units.every((unit) => Number(unit.conversion) > 0), {
    message: 'Conversion must be greater than zero.',
  });

const productScopeShape = {
  categoryId: z.union([z.string().guid('That category is not valid.'), z.literal('all')]).default('all'),
  /** `true` leaves out what has nothing on the shelf. A word, since `?inStock=false` must not mean yes. */
  inStock: z.enum(['true', 'false']).optional(),
};

/** Pages up to PICKER_PAGE_SIZE: the sale screen's product picker reads the whole active list at once. */
export const listProductsQuerySchema = listQuerySchemaWith({
  ...productScopeShape,
  /** In the online shop, or not. A word, as `inStock` is. */
  online: z.enum(['true', 'false']).optional(),
  pageSize: pageSizeField(PICKER_PAGE_SIZE),
});

/**
 * The totals band over the product list: every filter the list has, none of its
 * paging. `status` stays — whether a product is active is who is in the list, so
 * "120 products" has to mean the 120 rows.
 */
export const productStatsQuerySchema = listQuerySchema.omit({ page: true, pageSize: true }).extend(productScopeShape);

/** Whether the online shop shows it, and shows it first. Absent leaves it as it is; a new product is not online. */
const onlineShape = { showOnline: z.boolean().optional(), featured: z.boolean().optional() };

export const createProductSchema = z.object({
  name: nameField('Product name', { min: 2, max: 150 }),
  sku: skuField,
  barcode: barcodeField,
  categoryId: z.string(whenMissing('Category is required.')).guid('Choose a valid category.'),

  /** The base unit, by id. Alternatively `unit` by name; `pcs` when neither is given. */
  baseUnitId: z.string().guid('Choose a valid unit.').optional(),
  unit: unitNameField,
  /** Additional selling units. Empty for a product sold only in its base unit. */
  units: unitsField.default([]),

  purchasePrice: moneyField('Purchase price'),
  sellingPrice: moneyField('Selling price'),
  /** Optional: only meaningful for businesses that price wholesale separately. */
  wholesalePrice: optionalMoneyField('Wholesale price'),

  /** Threshold for the low-stock warning; falls back to the business setting when 0. */
  minimumStock: quantityField('Minimum stock').default('0'),

  description: optionalText(1000, 'Description'),
  active: z.boolean().default(true),
  ...onlineShape,
});

/**
 * What one row of an import may change on a product that already exists: any
 * field of a new product, none required, and none filled in on the row's behalf.
 *
 * Not `createProductSchema.partial()`. Since Zod 4 a field's default survives
 * `.partial()`, so a row that never mentions the minimum stock or the active
 * flag would reset them to 0 and "yes" — quietly reactivating a hidden product.
 */
export const importedProductUpdateSchema = createProductSchema.partial().extend({
  units: unitsField.optional(),
  minimumStock: quantityField('Minimum stock').optional(),
  active: z.boolean().optional(),
});

export const updateProductSchema = z
  .object({
    name: nameField('Product name', { min: 2, max: 150 }).optional(),
    sku: skuField.optional(),
    barcode: barcodeField,
    categoryId: z.string().guid('Choose a valid category.').optional(),
    baseUnitId: z.string().guid('Choose a valid unit.').optional(),
    unit: unitNameField,
    /** When present, replaces the product's selling units as a set. */
    units: unitsField.optional(),
    purchasePrice: moneyField('Purchase price').optional(),
    sellingPrice: moneyField('Selling price').optional(),
    wholesalePrice: optionalMoneyField('Wholesale price'),
    minimumStock: quantityField('Minimum stock').optional(),
    description: optionalText(1000, 'Description'),
    active: z.boolean().optional(),
    ...onlineShape,
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

/** Many products at once, from Settings: `all` is every product in use. */
export const setProductsOnlineSchema = z
  .object({
    productIds: z.union([
      z.literal('all'),
      z.array(z.string().guid('That product is not valid.')).min(1, 'Choose at least one product.').max(500, 'Choose at most 500 products.'),
    ]),
    ...onlineShape,
  })
  .refine(({ showOnline, featured }) => showOnline !== undefined || featured !== undefined, { message: 'No changes were supplied.' });

/**
 * The import's options, as a multipart form sends them: every field arrives as
 * text, so the two switches are `"true"` / `"false"`.
 */
const formFlag = z
  .union([z.boolean(), z.enum(['true', 'false'])])
  .optional()
  .transform((value) => value === true || value === 'true');

export const importProductsBodySchema = z.object({
  /** What to do with a row whose SKU is already in the catalogue. */
  mode: z.enum(['skip', 'update']).default('skip'),
  /** Create categories and units named in the file that do not exist yet. */
  createMissing: formFlag,
  /** Check the file and report, writing nothing. */
  dryRun: formFlag,
});

export const importTemplateQuerySchema = documentEncodingSchema.extend({
  format: z.enum(['xlsx', 'csv']).default('xlsx'),
});

export type ListProductsQuery = z.infer<typeof listProductsQuerySchema>;
export type ProductStatsQuery = z.infer<typeof productStatsQuerySchema>;
export type ProductUnitInput = z.infer<typeof productUnitSchema>;
export type CreateProductInput = z.infer<typeof createProductSchema>;
export type UpdateProductInput = z.infer<typeof updateProductSchema>;
export type SetProductsOnlineInput = z.infer<typeof setProductsOnlineSchema>;
