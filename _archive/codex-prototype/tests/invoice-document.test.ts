import { describe, expect, it } from 'vitest';
import { amountInWords } from '../server/src/modules/invoices/invoice-document.service';

describe('invoice amount in words', () => {
  it('converts representative invoice totals', () => {
    expect(amountInWords(0)).toBe('Zero');
    expect(amountInWords(42)).toBe('Forty Two');
    expect(amountInWords(1250)).toBe('One Thousand Two Hundred Fifty');
    expect(amountInWords(1_025_006)).toBe('One Million Twenty Five Thousand Six');
  });
});
