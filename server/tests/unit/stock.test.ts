import { describe, expect, it } from 'vitest';
import { StockDirection, StockMovementType } from '@prisma/client';
import { createMovementSchema, listStockQuerySchema, FIXED_DIRECTIONS, MANUAL_MOVEMENT_TYPES } from '../../src/modules/stock/stock.schema.js';
import { deriveStockStatus } from '../../src/modules/stock/stock.service.js';

const PRODUCT_ID = '11111111-1111-4111-8111-111111111111';

describe('deriveStockStatus', () => {
  it('reports zero or less as out of stock, whatever the thresholds', () => {
    expect(deriveStockStatus('0', '10', '5')).toBe('OUT_OF_STOCK');
    expect(deriveStockStatus('0', '0', '0')).toBe('OUT_OF_STOCK');
  });

  it("uses the product's own minimum stock when it has one", () => {
    expect(deriveStockStatus('10', '10', '2')).toBe('LOW_STOCK');
    expect(deriveStockStatus('11', '10', '2')).toBe('IN_STOCK');
  });

  it('falls back to the business threshold when the product has no minimum', () => {
    expect(deriveStockStatus('5', '0', '5')).toBe('LOW_STOCK');
    expect(deriveStockStatus('6', '0', '5')).toBe('IN_STOCK');
  });

  it('treats the threshold as inclusive — at the minimum is already low', () => {
    expect(deriveStockStatus('5', '5', '0')).toBe('LOW_STOCK');
  });

  it('never reports low stock when both thresholds are zero', () => {
    expect(deriveStockStatus('1', '0', '0')).toBe('IN_STOCK');
  });

  it('compares fractional quantities exactly', () => {
    expect(deriveStockStatus('2.5', '2.5', '0')).toBe('LOW_STOCK');
    expect(deriveStockStatus('2.501', '2.5', '0')).toBe('IN_STOCK');
  });
});

describe('manual movement types', () => {
  it('excludes sales and reversals, which only invoices may produce', () => {
    expect(MANUAL_MOVEMENT_TYPES).not.toContain(StockMovementType.SALE);
    expect(MANUAL_MOVEMENT_TYPES).not.toContain(StockMovementType.REVERSAL);
  });

  it('fixes the direction for every type except adjustments', () => {
    expect(FIXED_DIRECTIONS[StockMovementType.OPENING]).toBe(StockDirection.IN);
    expect(FIXED_DIRECTIONS[StockMovementType.ENTRY]).toBe(StockDirection.IN);
    expect(FIXED_DIRECTIONS[StockMovementType.RETURN]).toBe(StockDirection.IN);
    // A stock count can find a shortfall or a surplus, so this one is caller-chosen.
    expect(FIXED_DIRECTIONS[StockMovementType.ADJUSTMENT]).toBeNull();
  });
});

describe('createMovementSchema', () => {
  const base = { productId: PRODUCT_ID, movementType: StockMovementType.ENTRY, quantity: '10' };

  it('accepts an inbound entry without a direction', () => {
    expect(createMovementSchema.parse(base)).toMatchObject({ movementType: 'ENTRY', quantity: '10' });
  });

  it('rejects a sale or a reversal posted by hand', () => {
    for (const movementType of [StockMovementType.SALE, StockMovementType.REVERSAL]) {
      const result = createMovementSchema.safeParse({ ...base, movementType });
      expect(result.success, `${movementType} must be rejected`).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.message).toMatch(/invoices/i);
      }
    }
  });

  it('requires a direction for an adjustment', () => {
    const result = createMovementSchema.safeParse({ ...base, movementType: StockMovementType.ADJUSTMENT });
    expect(result.success).toBe(false);
    if (!result.success) expect(result.error.issues[0]?.path).toEqual(['direction']);

    expect(
      createMovementSchema.safeParse({
        ...base,
        movementType: StockMovementType.ADJUSTMENT,
        direction: StockDirection.OUT,
      }).success,
    ).toBe(true);
  });

  it('rejects a zero or negative quantity', () => {
    expect(createMovementSchema.safeParse({ ...base, quantity: '0' }).success).toBe(false);
    expect(createMovementSchema.safeParse({ ...base, quantity: '-5' }).success).toBe(false);
  });

  it('rejects more than three decimal places', () => {
    expect(createMovementSchema.parse({ ...base, quantity: '2.505' }).quantity).toBe('2.505');
    expect(createMovementSchema.safeParse({ ...base, quantity: '2.5051' }).success).toBe(false);
  });

  it('requires a valid product identifier', () => {
    expect(createMovementSchema.safeParse({ ...base, productId: 'RICE-5KG' }).success).toBe(false);
  });

  it('turns a blank note into null', () => {
    expect(createMovementSchema.parse({ ...base, notes: '   ' }).notes).toBeNull();
  });
});

describe('listStockQuerySchema', () => {
  it('defaults to an unfiltered, paginated first page', () => {
    expect(listStockQuerySchema.parse({})).toMatchObject({
      page: 1,
      pageSize: 25,
      status: 'all',
      categoryId: 'all',
      stockStatus: 'all',
    });
  });

  it('accepts only the three known stock statuses', () => {
    expect(listStockQuerySchema.parse({ stockStatus: 'LOW_STOCK' }).stockStatus).toBe('LOW_STOCK');
    expect(listStockQuerySchema.safeParse({ stockStatus: 'RUNNING_LOW' }).success).toBe(false);
  });

  it('caps the page size so a client cannot request the whole catalogue', () => {
    expect(listStockQuerySchema.safeParse({ pageSize: 1000 }).success).toBe(false);
  });
});
