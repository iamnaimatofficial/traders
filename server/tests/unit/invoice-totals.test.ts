import { describe, expect, it } from 'vitest';
import { AppError } from '../../src/utils/app-error.js';
import { calculateInvoiceTotals, formatInvoiceNumber } from '../../src/modules/invoices/invoice-totals.js';

const line = (quantity: string, unitPrice: string) => ({ quantity, unitPrice });

/** Reads the calculated figures back as plain strings for comparison. */
function totals(items: { quantity: string; unitPrice: string }[], discount = '0', paid = '0') {
  const result = calculateInvoiceTotals(items, discount, paid);
  return {
    lines: result.lines.map((entry) => entry.lineTotal.toString()),
    subtotal: result.subtotal.toString(),
    discount: result.discount.toString(),
    total: result.total.toString(),
    paidAmount: result.paidAmount.toString(),
    creditAmount: result.creditAmount.toString(),
  };
}

describe('calculateInvoiceTotals', () => {
  it('multiplies each line and sums them into the subtotal', () => {
    expect(totals([line('3', '125.50'), line('2', '49.25')])).toMatchObject({
      lines: ['376.5', '98.5'],
      subtotal: '475',
      total: '475',
    });
  });

  it('computes exactly, where floating point would not', () => {
    // 0.1 × 3 is 0.30000000000000004 as a float.
    expect(totals([line('3', '0.1')]).lines[0]).toBe('0.3');
    expect(totals([line('1', '0.1'), line('1', '0.2')]).subtotal).toBe('0.3');
  });

  it('rounds each line to two places, so the invoice adds up as printed', () => {
    // 3 × 10.005 = 30.015, which cannot be stored at two decimal places.
    const result = totals([line('3', '10.00'), line('1', '0.005')]);
    expect(result.lines).toEqual(['30', '0.01']);
    expect(result.subtotal).toBe('30.01');
  });

  it('handles fractional quantities', () => {
    expect(totals([line('2.5', '100')]).subtotal).toBe('250');
    expect(totals([line('0.125', '80')]).subtotal).toBe('10');
  });

  describe('payment cases from the plan', () => {
    const sale = [line('1', '50000')];

    it('full payment leaves no credit', () => {
      expect(totals(sale, '0', '50000')).toMatchObject({ total: '50000', paidAmount: '50000', creditAmount: '0' });
    });

    it('partial payment leaves the remainder as credit', () => {
      expect(totals(sale, '0', '20000')).toMatchObject({ total: '50000', paidAmount: '20000', creditAmount: '30000' });
    });

    it('a credit sale leaves the whole total outstanding', () => {
      expect(totals(sale, '0', '0')).toMatchObject({ total: '50000', paidAmount: '0', creditAmount: '50000' });
    });
  });

  describe('discount', () => {
    it('is subtracted from the subtotal', () => {
      expect(totals([line('2', '500')], '250')).toMatchObject({ subtotal: '1000', discount: '250', total: '750' });
    });

    it('may equal the subtotal, making the invoice free', () => {
      expect(totals([line('1', '100')], '100')).toMatchObject({ total: '0', creditAmount: '0' });
    });

    it('cannot exceed the subtotal', () => {
      expect(() => totals([line('1', '100')], '100.01')).toThrowError(/greater than the subtotal/i);
    });

    it('cannot be negative', () => {
      expect(() => totals([line('1', '100')], '-1')).toThrowError(/negative/i);
    });

    it('reduces the amount that can be paid', () => {
      expect(() => totals([line('1', '100')], '50', '60')).toThrowError(/greater than the invoice total/i);
      expect(totals([line('1', '100')], '50', '50')).toMatchObject({ total: '50', creditAmount: '0' });
    });
  });

  describe('paid amount', () => {
    it('cannot exceed the total — overpayment is refused, not turned into credit', () => {
      expect(() => totals([line('1', '100')], '0', '150')).toThrowError(/greater than the invoice total/i);
    });

    it('cannot be negative', () => {
      expect(() => totals([line('1', '100')], '0', '-1')).toThrowError(/negative/i);
    });
  });

  describe('rejected input', () => {
    it('refuses an invoice with no items', () => {
      expect(() => totals([])).toThrowError(/at least one item/i);
    });

    it('refuses a zero or negative quantity, naming the line', () => {
      try {
        totals([line('1', '10'), line('0', '10')]);
        expect.unreachable('a zero quantity should be rejected');
      } catch (error) {
        expect(error).toBeInstanceOf(AppError);
        expect((error as AppError).message).toMatch(/line 2/i);
        expect((error as AppError).details).toMatchObject({
          fieldErrors: { 'items.1.quantity': ['Quantity must be greater than zero.'] },
        });
      }
    });

    it('refuses a negative price, naming the line', () => {
      try {
        totals([line('1', '-5')]);
        expect.unreachable('a negative price should be rejected');
      } catch (error) {
        expect((error as AppError).details).toMatchObject({
          fieldErrors: { 'items.0.unitPrice': ['Price cannot be negative.'] },
        });
      }
    });

    it('accepts a price of zero — a giveaway line is a business decision, not an error', () => {
      expect(totals([line('1', '0')]).total).toBe('0');
    });

    it('surfaces every rejection as a 422, not a crash', () => {
      try {
        totals([]);
        expect.unreachable('an empty invoice should be rejected');
      } catch (error) {
        expect((error as AppError).status).toBe(422);
      }
    });
  });
});

describe('formatInvoiceNumber', () => {
  it('pads the sequence to six digits behind the configured prefix', () => {
    expect(formatInvoiceNumber('NT-', 1)).toBe('NT-000001');
    expect(formatInvoiceNumber('NT-', 42)).toBe('NT-000042');
    expect(formatInvoiceNumber('INV/2026/', 7)).toBe('INV/2026/000007');
  });

  it('does not truncate once the sequence outgrows six digits', () => {
    expect(formatInvoiceNumber('NT-', 1_234_567)).toBe('NT-1234567');
  });
});
