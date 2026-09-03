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

describe('line discounts', () => {
  const discounted = (
    quantity: string,
    unitPrice: string,
    discountType: 'AMOUNT' | 'PERCENT',
    discountValue: string,
    invoiceDiscount = '0',
  ) => {
    const result = calculateInvoiceTotals([{ quantity, unitPrice, discountType, discountValue }], invoiceDiscount, '0');
    const [first] = result.lines;
    return {
      lineSubtotal: first!.lineSubtotal.toString(),
      discount: first!.discount.toString(),
      lineTotal: first!.lineTotal.toString(),
      subtotal: result.subtotal.toString(),
      itemDiscount: result.itemDiscount.toString(),
      total: result.total.toString(),
    };
  };

  it('takes a fixed amount off the line, after the subtotal', () => {
    expect(discounted('3', '1200', 'AMOUNT', '100')).toMatchObject({
      lineSubtotal: '3600',
      discount: '100',
      lineTotal: '3500',
      subtotal: '3600',
      itemDiscount: '100',
      total: '3500',
    });
  });

  it('takes a percentage of the line subtotal, rounded to the cent', () => {
    expect(discounted('1', '2000', 'PERCENT', '10')).toMatchObject({ discount: '200', lineTotal: '1800' });
    // 12.5% of 33.33 is 4.16625 → 4.17
    expect(discounted('1', '33.33', 'PERCENT', '12.5')).toMatchObject({ discount: '4.17', lineTotal: '29.16' });
  });

  it('defaults to no discount when none is given', () => {
    expect(totals([line('2', '50')])).toMatchObject({ subtotal: '100', total: '100' });
  });

  it('keeps line discounts and the invoice discount separate, applying the invoice discount last', () => {
    expect(discounted('2', '1000', 'AMOUNT', '250', '100')).toMatchObject({
      subtotal: '2000',
      itemDiscount: '250',
      total: '1650',
    });
  });

  it('measures the invoice discount against the total after line discounts', () => {
    expect(() => discounted('1', '100', 'AMOUNT', '60', '50')).toThrowError(/greater than the subtotal/i);
    expect(discounted('1', '100', 'AMOUNT', '60', '40').total).toBe('0');
  });

  it('never lets a line go negative', () => {
    expect(() => discounted('1', '100', 'AMOUNT', '100.01')).toThrowError(/greater than the line subtotal/i);
    expect(() => discounted('1', '100', 'PERCENT', '101')).toThrowError(/more than 100%/i);
    expect(() => discounted('1', '100', 'AMOUNT', '-1')).toThrowError(/negative/i);
  });

  it('names the line that carries a bad discount', () => {
    try {
      calculateInvoiceTotals(
        [line('1', '10'), { quantity: '1', unitPrice: '10', discountType: 'AMOUNT', discountValue: '11' }],
        '0',
        '0',
      );
      expect.unreachable('an oversized line discount should be rejected');
    } catch (error) {
      expect((error as AppError).details).toMatchObject({
        fieldErrors: { 'items.1.discountValue': ['Discount cannot be greater than the line subtotal.'] },
      });
    }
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
