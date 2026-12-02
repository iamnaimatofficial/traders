import { describe, expect, it } from 'vitest';
import { createCustomerTypeSchema, updateCustomerTypeSchema } from '../../src/modules/customer-types/customer-type.schema.js';
import { createCategorySchema } from '../../src/modules/categories/category.schema.js';
import { createCustomerSchema, listCustomersQuerySchema, updateCustomerSchema } from '../../src/modules/customers/customer.schema.js';
import { createProductSchema, listProductsQuerySchema, updateProductSchema } from '../../src/modules/products/product.schema.js';
import { createSupplierSchema, updateSupplierSchema } from '../../src/modules/suppliers/supplier.schema.js';

const TYPE_ID = '11111111-1111-4111-8111-111111111111';
const CATEGORY_ID = '22222222-2222-4222-8222-222222222222';

describe('customer type schema', () => {
  it('trims the name and defaults to active', () => {
    expect(createCustomerTypeSchema.parse({ name: '  Wholesale  ' })).toEqual({ name: 'Wholesale', active: true });
  });

  it('rejects a name that is too short', () => {
    expect(createCustomerTypeSchema.safeParse({ name: 'A' }).success).toBe(false);
  });

  it('rejects an update with no changes', () => {
    expect(updateCustomerTypeSchema.safeParse({}).success).toBe(false);
  });
});

describe('category schema', () => {
  it('turns a blank description into null rather than an empty string', () => {
    expect(createCategorySchema.parse({ name: 'Dairy', description: '   ' }).description).toBeNull();
  });

  it('requires a name', () => {
    expect(createCategorySchema.safeParse({ description: 'x' }).success).toBe(false);
  });
});

describe('customer schema', () => {
  const valid = { name: 'Ali Traders', typeId: TYPE_ID };

  it('defaults the opening balance to zero and the record to active', () => {
    const parsed = createCustomerSchema.parse(valid);
    expect(parsed.openingBalance).toBe('0');
    expect(parsed.active).toBe(true);
    // Omitted, so the schema leaves it absent; the service then stores null.
    expect(parsed.creditLimit).toBeUndefined();
  });

  it('normalises an opening balance to a canonical decimal string', () => {
    expect(createCustomerSchema.parse({ ...valid, openingBalance: 25000 }).openingBalance).toBe('25000');
    expect(createCustomerSchema.parse({ ...valid, openingBalance: '25000.50' }).openingBalance).toBe('25000.50');
  });

  it('rejects a negative opening balance or credit limit', () => {
    expect(createCustomerSchema.safeParse({ ...valid, openingBalance: -1 }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ ...valid, creditLimit: '-100' }).success).toBe(false);
  });

  it('requires a valid customer type identifier', () => {
    expect(createCustomerSchema.safeParse({ ...valid, typeId: 'Regular' }).success).toBe(false);
    expect(createCustomerSchema.safeParse({ name: 'Ali Traders' }).success).toBe(false);
  });

  it('does not accept an opening balance on update — history is not rewritten', () => {
    const parsed = updateCustomerSchema.parse({ name: 'Ali Traders Ltd', openingBalance: 99999 } as never);
    expect(parsed).not.toHaveProperty('openingBalance');
  });

  it('leaves an unmentioned credit limit alone on a partial update', () => {
    // Regression: the optional-amount schema used to emit `creditLimit: null`
    // for a body that never mentioned it, so editing a phone number silently
    // erased the customer's credit limit.
    const parsed = updateCustomerSchema.parse({ phone: '03001234567' });
    expect(parsed).not.toHaveProperty('creditLimit');
    expect(parsed.creditLimit).toBeUndefined();

    // An explicit blank still clears it — that distinction is the whole point.
    expect(updateCustomerSchema.parse({ creditLimit: '' }).creditLimit).toBeNull();
    expect(updateCustomerSchema.parse({ creditLimit: null }).creditLimit).toBeNull();
  });

  it('rejects a body with nothing in it, even though optional fields exist', () => {
    expect(updateCustomerSchema.safeParse({}).success).toBe(false);
  });

  it('defaults the list query to page 1 with a capped page size', () => {
    expect(listCustomersQuerySchema.parse({})).toMatchObject({ page: 1, pageSize: 25, status: 'all', typeId: 'all' });
    // The cap is the picker's, 2,000, so the sale screen reads every customer in one request.
    expect(listCustomersQuerySchema.parse({ pageSize: 2000 }).pageSize).toBe(2000);
    expect(listCustomersQuerySchema.safeParse({ pageSize: 2001 }).success).toBe(false);
  });

  it('accepts a type filter only as a UUID or the literal "all"', () => {
    expect(listCustomersQuerySchema.parse({ typeId: TYPE_ID }).typeId).toBe(TYPE_ID);
    expect(listCustomersQuerySchema.safeParse({ typeId: 'wholesale' }).success).toBe(false);
  });
});

describe('product schema', () => {
  const valid = { name: 'Basmati Rice 5kg', sku: 'rice-5kg', categoryId: CATEGORY_ID, purchasePrice: '900', sellingPrice: '1100' };

  it('upper-cases the SKU so uniqueness is effectively case-insensitive', () => {
    expect(createProductSchema.parse(valid).sku).toBe('RICE-5KG');
  });

  it('defaults minimum stock and selling units; the base unit is resolved by the service', () => {
    const parsed = createProductSchema.parse(valid);
    expect(parsed.minimumStock).toBe('0');
    expect(parsed.units).toEqual([]);
    expect(parsed.baseUnitId).toBeUndefined();
    expect(parsed.unit).toBeUndefined();
  });

  it('accepts the base unit by name or by id', () => {
    expect(createProductSchema.parse({ ...valid, unit: ' ctn ' }).unit).toBe('ctn');
    expect(createProductSchema.parse({ ...valid, baseUnitId: CATEGORY_ID }).baseUnitId).toBe(CATEGORY_ID);
  });

  it('validates selling units: distinct, positive conversion, priced', () => {
    const carton = { unitId: CATEGORY_ID, conversion: '24', sellingPrice: '1050' };
    expect(createProductSchema.parse({ ...valid, units: [carton] }).units).toHaveLength(1);
    expect(createProductSchema.safeParse({ ...valid, units: [carton, carton] }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, units: [{ ...carton, conversion: '0' }] }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, units: [{ ...carton, sellingPrice: '' }] }).success).toBe(false);
  });

  it('never accepts a stock figure — stock is owned by the stock service', () => {
    const parsed = createProductSchema.parse({ ...valid, currentStock: 500, openingStock: 500 } as never);
    expect(parsed).not.toHaveProperty('currentStock');
    expect(parsed).not.toHaveProperty('openingStock');
    expect(updateProductSchema.parse({ name: 'Basmati Rice 10kg', currentStock: 500 } as never)).not.toHaveProperty(
      'currentStock',
    );
  });

  it('rejects a SKU containing characters unsafe in a document reference', () => {
    expect(createProductSchema.safeParse({ ...valid, sku: '../etc' }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, sku: 'RICE 5KG' }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, sku: '' }).success).toBe(false);
  });

  it('treats a blank barcode as null so blanks never collide on the unique index', () => {
    expect(createProductSchema.parse({ ...valid, barcode: '' }).barcode).toBeNull();
    expect(createProductSchema.parse({ ...valid, barcode: '  ' }).barcode).toBeNull();
    expect(createProductSchema.parse({ ...valid, barcode: '8964000123456' }).barcode).toBe('8964000123456');
  });

  it('requires both prices and rejects negatives', () => {
    expect(createProductSchema.safeParse({ ...valid, sellingPrice: undefined }).success).toBe(false);
    expect(createProductSchema.safeParse({ ...valid, purchasePrice: '-5' }).success).toBe(false);
  });

  it('allows a wholesale price to be omitted', () => {
    expect(createProductSchema.parse(valid).wholesalePrice).toBeUndefined();
    expect(createProductSchema.parse({ ...valid, wholesalePrice: '1050' }).wholesalePrice).toBe('1050');
  });

  it('leaves an unmentioned wholesale price alone on a partial update', () => {
    expect(updateProductSchema.parse({ sellingPrice: '1200' })).not.toHaveProperty('wholesalePrice');
    // Blank still clears it.
    expect(updateProductSchema.parse({ wholesalePrice: '' }).wholesalePrice).toBeNull();
  });

  it('rejects a product update with nothing in it', () => {
    expect(updateProductSchema.safeParse({}).success).toBe(false);
  });

  it('allows three decimal places on minimum stock but not four', () => {
    expect(createProductSchema.parse({ ...valid, minimumStock: '2.500' }).minimumStock).toBe('2.500');
    expect(createProductSchema.safeParse({ ...valid, minimumStock: '2.5001' }).success).toBe(false);
  });

  it('accepts a category filter only as a UUID or "all"', () => {
    expect(listProductsQuerySchema.parse({}).categoryId).toBe('all');
    expect(listProductsQuerySchema.safeParse({ categoryId: 'dairy' }).success).toBe(false);
  });
});

describe('supplier schema', () => {
  const valid = { companyName: 'Metro Wholesale' };

  it('defaults the opening balance to zero', () => {
    expect(createSupplierSchema.parse(valid).openingBalance).toBe('0');
  });

  it('turns blank contact details into null', () => {
    const parsed = createSupplierSchema.parse({ ...valid, contactPerson: '', phone: '   ' });
    expect(parsed.contactPerson).toBeNull();
    expect(parsed.phone).toBeNull();
  });

  it('does not accept an opening balance on update', () => {
    expect(updateSupplierSchema.parse({ companyName: 'Metro', openingBalance: 5000 } as never)).not.toHaveProperty(
      'openingBalance',
    );
  });

  it('rejects an update with no changes', () => {
    expect(updateSupplierSchema.safeParse({}).success).toBe(false);
  });
});
