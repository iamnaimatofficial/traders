import { describe, expect, it } from 'vitest';
import { computeTotals } from './invoice-totals';

const line = (quantity: string, unitPrice: string) => ({ quantity, unitPrice });

const lineTotals = (items: Parameters<typeof computeTotals>[0]) =>
  computeTotals(items, '', '').lines.map((entry) => entry.total);

describe('computeTotals (display only)', () => {
  it('matches the server: each line rounded to two places, then summed', () => {
    const result = computeTotals([line('3', '125.50'), line('2', '49.25')], '', '');
    expect(result.lines.map((entry) => entry.total)).toEqual(['376.50', '98.50']);
    expect(result.subtotal).toBe('475.00');
    expect(result.total).toBe('475.00');
  });

  it('shows no floating-point residue', () => {
    // 3 × 0.1 is 0.30000000000000004 as a float.
    expect(computeTotals([line('3', '0.1')], '', '').subtotal).toBe('0.30');
    expect(computeTotals([line('1', '0.1'), line('1', '0.2')], '', '').subtotal).toBe('0.30');
  });

  it('subtracts the discount and splits the total between paid and credit', () => {
    const result = computeTotals([line('1', '50000')], '0', '20000');
    expect(result).toMatchObject({ total: '50000.00', paidAmount: '20000.00', creditAmount: '30000.00' });
  });

  it('treats an empty invoice as zero rather than failing while the operator types', () => {
    expect(computeTotals([], '', '')).toMatchObject({ subtotal: '0.00', total: '0.00', creditAmount: '0.00' });
  });

  it('ignores blank and half-typed lines instead of showing NaN', () => {
    const result = computeTotals([line('', ''), line('2', ''), line('', '50'), line('1', '10')], '', '');
    expect(result.subtotal).toBe('10.00');
    expect(lineTotals([line('', ''), line('2', ''), line('', '50'), line('1', '10')])).toEqual([
      '0.00',
      '0.00',
      '0.00',
      '10.00',
    ]);
  });

  it('never shows a negative total while a discount is being typed', () => {
    // The server would reject this; the panel clamps rather than flashing "−900".
    expect(computeTotals([line('1', '100')], '1000', '').total).toBe('0.00');
  });

  it('never shows negative credit when the paid amount is being typed', () => {
    expect(computeTotals([line('1', '100')], '', '5000')).toMatchObject({
      paidAmount: '100.00',
      creditAmount: '0.00',
    });
  });

  it('handles fractional quantities', () => {
    expect(computeTotals([line('1.5', '80')], '', '').subtotal).toBe('120.00');
    expect(computeTotals([line('2.5', '100')], '', '').subtotal).toBe('250.00');
  });

  it('ignores a malformed amount rather than propagating NaN through the totals', () => {
    expect(computeTotals([line('1', '1,000'), line('1', '10')], '', '').subtotal).toBe('10.00');
  });

  describe('line discounts', () => {
    it('takes a fixed amount off the line after its subtotal, and sums them as product discounts', () => {
      const result = computeTotals([{ ...line('3', '1200'), discountType: 'AMOUNT', discountValue: '100' }], '', '');
      expect(result.lines[0]).toEqual({ subtotal: '3600.00', discount: '100.00', total: '3500.00' });
      expect(result).toMatchObject({ subtotal: '3600.00', itemDiscount: '100.00', total: '3500.00' });
    });

    it('takes a percentage of the line subtotal, rounded to the cent like the server', () => {
      const result = computeTotals([{ ...line('1', '33.33'), discountType: 'PERCENT', discountValue: '12.5' }], '', '');
      expect(result.lines[0]).toEqual({ subtotal: '33.33', discount: '4.17', total: '29.16' });
    });

    it('applies the invoice discount after the line discounts', () => {
      const result = computeTotals([{ ...line('2', '1000'), discountType: 'AMOUNT', discountValue: '250' }], '100', '');
      expect(result).toMatchObject({ subtotal: '2000.00', itemDiscount: '250.00', discount: '100.00', total: '1650.00' });
    });

    it('never lets a line go negative while the discount is being typed', () => {
      expect(lineTotals([{ ...line('1', '100'), discountType: 'AMOUNT', discountValue: '500' }])).toEqual(['0.00']);
      expect(lineTotals([{ ...line('1', '100'), discountType: 'PERCENT', discountValue: '250' }])).toEqual(['0.00']);
    });
  });
});
