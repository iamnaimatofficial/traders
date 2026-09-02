import { describe, expect, it } from 'vitest';
import { computeTotals } from './invoice-totals';

const line = (quantity: string, unitPrice: string) => ({ quantity, unitPrice });

describe('computeTotals (display only)', () => {
  it('matches the server: each line rounded to two places, then summed', () => {
    const result = computeTotals([line('3', '125.50'), line('2', '49.25')], '', '');
    expect(result.lines).toEqual(['376.50', '98.50']);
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
    expect(result.lines).toEqual(['0.00', '0.00', '0.00', '10.00']);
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
});
