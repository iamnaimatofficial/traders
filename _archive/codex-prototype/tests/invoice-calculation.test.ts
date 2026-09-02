import { describe, expect, it } from 'vitest';
import { calculateInvoice } from '../server/src/modules/invoices/invoice.service';

describe('invoice totals', () => {
  it('recalculates subtotal, discount, and total with decimal-safe arithmetic', () => {
    const result = calculateInvoice([
      { productId: 'a', quantity: 3, unitPrice: 125.5 },
      { productId: 'b', quantity: 2, unitPrice: 49.25 },
    ], 25);
    expect(result.subtotal.toString()).toBe('475');
    expect(result.discount.toString()).toBe('25');
    expect(result.total.toString()).toBe('450');
  });

  it('rejects empty invoices and discounts above the subtotal', () => {
    expect(() => calculateInvoice([], 0)).toThrow('Add at least one invoice item');
    expect(() => calculateInvoice([{ productId: 'a', quantity: 1, unitPrice: 10 }], 11)).toThrow('Discount must be between zero and the subtotal');
  });

  it('rejects zero quantities and negative prices', () => {
    expect(() => calculateInvoice([{ productId: 'a', quantity: 0, unitPrice: 10 }], 0)).toThrow('quantities must be positive');
    expect(() => calculateInvoice([{ productId: 'a', quantity: 1, unitPrice: -1 }], 0)).toThrow('prices cannot be negative');
  });
});
