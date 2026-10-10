import { describe, expect, it } from 'vitest';
import { Prisma, StockDirection, StockMovementType } from '@prisma/client';
import { createMovementSchema, listStockQuerySchema, FIXED_DIRECTIONS, MANUAL_MOVEMENT_TYPES } from '../../src/modules/stock/stock.schema.js';
import { deriveStockStatus, weightedAverageCost } from '../../src/modules/stock/stock.service.js';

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

describe('weightedAverageCost', () => {
  const d = (value: string) => new Prisma.Decimal(value);

  it('blends the new price with the stock already on hand', () => {
    // 100 bags at 2,000 plus 50 bags that cost 115,000 (2,300 each).
    // (200,000 + 115,000) / 150 = 2,100 — the cost of a bag from the whole shelf.
    expect(weightedAverageCost(d('100'), d('2000'), d('50'), d('115000')).toString()).toBe('2100');
  });

  it('is simply the price paid when nothing was on hand', () => {
    expect(weightedAverageCost(d('0'), d('2000'), d('50'), d('115000')).toString()).toBe('2300');
  });

  it('does not let an impossible negative stock figure drag the cost the wrong way', () => {
    // The invariant forbids negative stock, but a corrupted cache must not turn a
    // purchase into a negative-weight average. It is treated as an empty shelf.
    expect(weightedAverageCost(d('-40'), d('2000'), d('50'), d('115000')).toString()).toBe('2300');
  });

  it('uses the purchase total, so the cost is not rounded twice', () => {
    // 3 pieces for 100.00 is 33.3333… each. Averaged from the total it is exact;
    // averaged from a per-piece price already rounded to 33.33 it would drift.
    expect(weightedAverageCost(d('0'), d('0'), d('3'), d('100')).toString()).toBe('33.33');
    expect(weightedAverageCost(d('3'), d('33.33'), d('3'), d('100')).toString()).toBe('33.33');
  });

  it('rounds to the cent, the resolution the cost price is stored at', () => {
    // 10 at 10.00 plus 3 that cost 10.01 in total: 110.01 / 13 = 8.4623…
    expect(weightedAverageCost(d('10'), d('10'), d('3'), d('10.01')).toString()).toBe('8.46');
  });

  it('conserves value: buying in two lots in either order ends at the same cost', () => {
    // The property that makes weighted average safe under concurrent purchases:
    // 100 @ 2,000, then lots costing 115,000 (50) and 125,000 (50).
    const afterA = weightedAverageCost(d('100'), d('2000'), d('50'), d('115000'));
    const aThenB = weightedAverageCost(d('150'), afterA, d('50'), d('125000'));

    const afterB = weightedAverageCost(d('100'), d('2000'), d('50'), d('125000'));
    const bThenA = weightedAverageCost(d('150'), afterB, d('50'), d('115000'));

    expect(aThenB.toString()).toBe('2200');
    expect(bThenA.toString()).toBe('2200');
  });
});

describe('createMovementSchema — purchases', () => {
  const entry = { productId: PRODUCT_ID, movementType: 'ENTRY', quantity: '10' };
  const SUPPLIER_ID = '22222222-2222-4222-8222-222222222222';

  it('accepts a plain entry with no cost, exactly as before', () => {
    expect(createMovementSchema.safeParse(entry).success).toBe(true);
  });

  it('accepts a priced entry, with or without a supplier', () => {
    expect(createMovementSchema.safeParse({ ...entry, unitCost: '2300' }).success).toBe(true);
    expect(createMovementSchema.safeParse({ ...entry, unitCost: '2300', supplierId: SUPPLIER_ID }).success).toBe(true);
  });

  it('treats a blank cost as not given, so an empty form box is not an error', () => {
    const parsed = createMovementSchema.safeParse({ ...entry, unitCost: '' });
    expect(parsed.success).toBe(true);
  });

  it('refuses a supplier with no cost, because there would be nothing to post to their balance', () => {
    const parsed = createMovementSchema.safeParse({ ...entry, supplierId: SUPPLIER_ID });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain('what it cost');
  });

  it.each(['OPENING', 'RETURN', 'ADJUSTMENT'])('refuses a cost on a %s — stock that was never bought has no price', (movementType) => {
    const parsed = createMovementSchema.safeParse({ ...entry, movementType, direction: 'IN', unitCost: '2300' });
    expect(parsed.success).toBe(false);
    expect(JSON.stringify(parsed.error?.issues)).toContain('only be recorded on a stock entry');
  });

  it('refuses a cost of zero, which is a slip rather than a price', () => {
    expect(createMovementSchema.safeParse({ ...entry, unitCost: '0' }).success).toBe(false);
  });

  it('refuses a cost with more than two decimal places or a negative one', () => {
    expect(createMovementSchema.safeParse({ ...entry, unitCost: '10.555' }).success).toBe(false);
    expect(createMovementSchema.safeParse({ ...entry, unitCost: '-5' }).success).toBe(false);
  });

  it('refuses a supplier that is not an id', () => {
    expect(createMovementSchema.safeParse({ ...entry, unitCost: '5', supplierId: 'Punjab Mills' }).success).toBe(false);
  });
});
