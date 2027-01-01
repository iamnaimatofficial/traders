import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  decimalToString,
  isPositive,
  moneyField,
  percentChange,
  percentOf,
  optionalMoneyField,
  quantityField,
  toDecimal,
  toOptionalDecimal,
} from '../../src/utils/numeric.js';

const money = moneyField('Price');
const optionalMoney = optionalMoneyField('Credit limit');
const quantity = quantityField('Minimum stock');

describe('moneyField', () => {
  it('accepts a numeric string and returns it unchanged', () => {
    expect(money.parse('1250.55')).toBe('1250.55');
  });

  it('accepts a number from a JSON body', () => {
    expect(money.parse(1250.55)).toBe('1250.55');
    expect(money.parse(0)).toBe('0');
  });

  it('trims surrounding whitespace from form input', () => {
    expect(money.parse('  99.99  ')).toBe('99.99');
  });

  it('rejects more than two decimal places', () => {
    expect(money.safeParse('10.005').success).toBe(false);
  });

  it('rejects negative amounts', () => {
    expect(money.safeParse('-1').success).toBe(false);
    expect(money.safeParse(-0.01).success).toBe(false);
  });

  it('rejects blank, non-numeric and non-finite input', () => {
    for (const value of ['', '   ', 'abc', '1,250.00', null, undefined, {}, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(money.safeParse(value).success, `${String(value)} should be rejected`).toBe(false);
    }
  });

  it('rejects a value carrying floating-point noise instead of silently rounding it', () => {
    // 0.1 + 0.2 === 0.30000000000000004. Accepting it would write an amount the
    // user never entered, so it is refused at the boundary.
    expect(money.safeParse(0.1 + 0.2).success).toBe(false);
  });

  it('rejects an amount too large for Decimal(14,2)', () => {
    expect(money.safeParse('1234567890123.00').success).toBe(false);
  });
});

describe('optionalMoneyField', () => {
  it('distinguishes an amount that was omitted from one explicitly cleared', () => {
    // Absent means "leave the stored value alone"; blank or null means "clear
    // it". Collapsing the two let a partial update wipe a column the caller
    // never mentioned — a customer edit that only changed a phone number was
    // silently erasing the credit limit.
    expect(optionalMoney.parse(undefined)).toBeUndefined();
    expect(optionalMoney.parse(null)).toBeNull();
    expect(optionalMoney.parse('')).toBeNull();
    expect(optionalMoney.parse('   ')).toBeNull();
  });

  it('still validates a supplied amount', () => {
    expect(optionalMoney.parse('500')).toBe('500');
    expect(optionalMoney.safeParse('-5').success).toBe(false);
  });
});

describe('quantityField', () => {
  it('allows three decimal places', () => {
    expect(quantity.parse('12.345')).toBe('12.345');
  });

  it('rejects four decimal places', () => {
    expect(quantity.safeParse('12.3456').success).toBe(false);
  });
});

describe('decimal conversion', () => {
  it('builds a Decimal from the canonical string without precision loss', () => {
    expect(toDecimal('1250.55')).toBeInstanceOf(Prisma.Decimal);
    expect(toDecimal('1250.55').toString()).toBe('1250.55');
    expect(toDecimal('0.07').equals(new Prisma.Decimal('0.07'))).toBe(true);
  });

  it('adds decimals exactly, where floats would not', () => {
    const sum = toDecimal('0.1').add(toDecimal('0.2'));
    expect(sum.toString()).toBe('0.3');
    expect(0.1 + 0.2).not.toBe(0.3);
  });

  it('passes null straight through for optional columns', () => {
    expect(toOptionalDecimal(null)).toBeNull();
    expect(toOptionalDecimal(undefined)).toBeNull();
    expect(toOptionalDecimal('12.50')?.toString()).toBe('12.5');
  });

  it('serialises a Decimal back to a string for JSON', () => {
    expect(decimalToString(new Prisma.Decimal('1250.55'))).toBe('1250.55');
  });
});

describe('isPositive', () => {
  it('distinguishes a real opening balance from zero', () => {
    expect(isPositive('0')).toBe(false);
    expect(isPositive('0.00')).toBe(false);
    expect(isPositive('0.01')).toBe(true);
    expect(isPositive('25000')).toBe(true);
  });

  it('is false, rather than an error, for something that is not a number', () => {
    expect(isPositive('abc')).toBe(false);
    expect(isPositive('')).toBe(false);
    expect(isPositive(null as unknown as string)).toBe(false);
  });
});

describe('percentChange', () => {
  const d = (value: string) => new Prisma.Decimal(value);

  it('gives the change to one decimal, with its sign', () => {
    expect(percentChange(d('112'), d('100'))).toBe('12.0');
    expect(percentChange(d('95.5'), d('100'))).toBe('-4.5');
  });

  it('reads climbing out of a loss as a rise', () => {
    expect(percentChange(d('50'), d('-100'))).toBe('150.0');
  });

  it('has no change to give when there is no earlier figure', () => {
    expect(percentChange(d('5'), d('0'))).toBeNull();
  });
});

describe('percentOf', () => {
  it('is null when returns took sales below nothing, where a margin would read backwards', () => {
    expect(percentOf(new Prisma.Decimal(-170), new Prisma.Decimal(-950))).toBeNull();
  });

  const d = (value: string) => new Prisma.Decimal(value);

  it('gives a share to one decimal', () => {
    expect(percentOf(d('32400'), d('128400'))).toBe('25.2');
    expect(percentOf(d('-150'), d('4350'))).toBe('-3.4');
  });

  it('has no share to give of nothing', () => {
    expect(percentOf(d('1'), d('0'))).toBeNull();
  });
});
