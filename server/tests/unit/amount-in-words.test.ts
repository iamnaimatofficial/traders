import { describe, expect, it } from 'vitest';
import { amountInWords } from '../../src/utils/amount-in-words.js';

describe('amountInWords', () => {
  it('spells the small numbers', () => {
    expect(amountInWords('0')).toBe('Zero');
    expect(amountInWords('7')).toBe('Seven');
    expect(amountInWords('13')).toBe('Thirteen');
    expect(amountInWords('20')).toBe('Twenty');
    expect(amountInWords('42')).toBe('Forty Two');
    expect(amountInWords('99')).toBe('Ninety Nine');
  });

  it('spells hundreds without an "and"', () => {
    expect(amountInWords('100')).toBe('One Hundred');
    expect(amountInWords('101')).toBe('One Hundred One');
    expect(amountInWords('250')).toBe('Two Hundred Fifty');
    expect(amountInWords('999')).toBe('Nine Hundred Ninety Nine');
  });

  it('spells each scale', () => {
    expect(amountInWords('1000')).toBe('One Thousand');
    expect(amountInWords('1250')).toBe('One Thousand Two Hundred Fifty');
    expect(amountInWords('1000000')).toBe('One Million');
    expect(amountInWords('1025006')).toBe('One Million Twenty Five Thousand Six');
    expect(amountInWords('2000000000')).toBe('Two Billion');
  });

  it('skips a scale that is absent rather than saying "zero thousand"', () => {
    expect(amountInWords('1000001')).toBe('One Million One');
    expect(amountInWords('1000100')).toBe('One Million One Hundred');
  });

  describe('the fractional part', () => {
    it('is spelled out, because an invoice that drops the paisa is not usable', () => {
      expect(amountInWords('1250.55')).toBe('One Thousand Two Hundred Fifty and Fifty Five');
      expect(amountInWords('0.07')).toBe('Zero and Seven');
    });

    it('is omitted when it is zero', () => {
      expect(amountInWords('1250.00')).toBe('One Thousand Two Hundred Fifty');
      expect(amountInWords('1250')).toBe('One Thousand Two Hundred Fifty');
    });

    it('is padded correctly — .5 is fifty, not five', () => {
      expect(amountInWords('10.5')).toBe('Ten and Fifty');
      expect(amountInWords('10.05')).toBe('Ten and Five');
    });

    it('rounds to two places the way money is stored', () => {
      expect(amountInWords('10.004')).toBe('Ten');
      expect(amountInWords('10.005')).toBe('Ten and One');
    });

    it('carries into the whole part when rounding reaches a full unit', () => {
      // 9.999 rounds to 10.00, so the words must say Ten — not "Nine and One
      // Hundred", which is what a naive implementation produces.
      expect(amountInWords('9.999')).toBe('Ten');
      expect(amountInWords('0.999')).toBe('One');
    });
  });

  describe('currency naming', () => {
    it('names both parts when asked', () => {
      expect(amountInWords('1250.55', { currencyName: 'Rupees', fractionName: 'Paisa' })).toBe(
        'One Thousand Two Hundred Fifty Rupees and Fifty Five Paisa',
      );
    });

    it('omits the fraction name when there is no fraction', () => {
      expect(amountInWords('1250', { currencyName: 'Rupees', fractionName: 'Paisa' })).toBe(
        'One Thousand Two Hundred Fifty Rupees',
      );
    });
  });

  it('handles a negative amount', () => {
    expect(amountInWords('-50')).toBe('Minus Fifty');
    expect(amountInWords('-0.50')).toBe('Minus Zero and Fifty');
  });

  it('does not say "minus zero"', () => {
    expect(amountInWords('-0')).toBe('Zero');
    expect(amountInWords('-0.00')).toBe('Zero');
  });

  it('keeps every digit beyond what a JavaScript number holds exactly', () => {
    // 9007199254740993 is Number.MAX_SAFE_INTEGER + 2, which a float rounds down
    // to ...992. The whole part is handled as a bigint, so the trailing digits
    // survive — the composition above a trillion is "N Thousand Trillion",
    // which is correct short scale.
    expect(amountInWords('9007199254740993')).toBe(
      'Nine Thousand Seven Trillion One Hundred Ninety Nine Billion Two Hundred Fifty Four Million Seven Hundred Forty Thousand Nine Hundred Ninety Three',
    );
  });

  it('refuses input that is not a number rather than printing nonsense', () => {
    for (const bad of ['', 'abc', '1,250.00', '1.2.3', 'NaN']) {
      expect(() => amountInWords(bad), bad).toThrowError(/expected a decimal number/i);
    }
  });
});
