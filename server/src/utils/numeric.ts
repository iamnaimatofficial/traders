import { Prisma } from '@prisma/client';
import { z } from 'zod';

/**
 * Monetary and quantity handling.
 *
 * Money never travels through a JavaScript float. Input is validated as a
 * canonical decimal *string* and handed to `Prisma.Decimal` in that form, so the
 * value written to PostgreSQL is exactly what the user typed. Output is
 * serialised back to a string, because a JSON number cannot represent a decimal
 * exactly and the client must never re-derive a persisted amount.
 */

/** Money: up to 12 integer digits and 2 decimal places, matching Decimal(14,2). */
const MONEY_PATTERN = /^\d{1,12}(\.\d{1,2})?$/;

/** Quantity: up to 11 integer digits and 3 decimal places, matching Decimal(14,3). */
const QUANTITY_PATTERN = /^\d{1,11}(\.\d{1,3})?$/;

/**
 * Normalises a form value to a plain decimal string.
 * Returns `null` for anything that is not a usable numeric input, which the
 * calling schema then reports as a validation error.
 */
function normaliseNumericInput(value: unknown): string | null {
  if (typeof value === 'number') {
    // A non-finite or float-noise value ("0.30000000000000004") fails the
    // pattern check below rather than being silently rounded.
    return Number.isFinite(value) ? String(value) : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length === 0 ? null : trimmed;
  }
  return null;
}

/**
 * A required monetary amount. Accepts a number or a numeric string (HTML number
 * inputs submit strings) and yields a canonical decimal string.
 */
export function moneyField(label: string) {
  return z
    .unknown()
    .transform(normaliseNumericInput)
    .refine((value): value is string => value !== null && MONEY_PATTERN.test(value), {
      message: `${label} must be an amount of 0 or more, with at most 2 decimal places.`,
    });
}

/** An optional monetary amount. Blank, null and undefined all become `null`. */
export function optionalMoneyField(label: string) {
  return z
    .unknown()
    .transform(normaliseNumericInput)
    .refine((value): value is string | null => value === null || MONEY_PATTERN.test(value), {
      message: `${label} must be an amount of 0 or more, with at most 2 decimal places.`,
    })
    /**
     * `.optional()` must be the outermost wrapper.
     *
     * Without it the inner transform runs even when the key is absent from the
     * body, producing `null` and putting the field into the parsed output. A
     * partial update that simply did not mention the amount would then read as
     * "set this to null" and silently clear a stored value. With the wrapper an
     * absent key stays absent, and only an explicit `null` or empty string
     * clears the column.
     */
    .optional();
}

/** A required quantity. */
export function quantityField(label: string) {
  return z
    .unknown()
    .transform(normaliseNumericInput)
    .refine((value): value is string => value !== null && QUANTITY_PATTERN.test(value), {
      message: `${label} must be a quantity of 0 or more, with at most 3 decimal places.`,
    });
}

/** Builds a Decimal from the canonical string produced by the schemas above. */
export function toDecimal(value: string): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

export function toOptionalDecimal(value: string | null | undefined): Prisma.Decimal | null {
  return value === null || value === undefined ? null : new Prisma.Decimal(value);
}

/** Serialises a Decimal column for the API. */
export function decimalToString(value: Prisma.Decimal): string {
  return value.toString();
}

export function optionalDecimalToString(value: Prisma.Decimal | null): string | null {
  return value === null ? null : value.toString();
}

/**
 * True when a decimal string represents a value greater than zero.
 *
 * Total on purpose: a rule that compares two fields can be handed a field that
 * has already failed its own check, and "not a number" is simply "not positive".
 */
export function isPositive(value: string): boolean {
  try {
    return new Prisma.Decimal(value).gt(0);
  } catch {
    return false;
  }
}

/**
 * Normalises a numeric value returned by raw SQL.
 *
 * PostgreSQL renders `NUMERIC(14,2)` as "7500.00" when cast to text, while
 * `Prisma.Decimal.toString()` gives "7500". Both are correct, but an API that
 * returns each in different places is not: the same balance would arrive in two
 * shapes depending on which endpoint served it. Every raw-SQL decimal passes
 * through here so the contract stays single-valued.
 */
export function normaliseDecimalString(value: string): string {
  return new Prisma.Decimal(value).toString();
}

export function normaliseOptionalDecimalString(value: string | null | undefined): string | null {
  return value === null || value === undefined ? null : normaliseDecimalString(value);
}

/**
 * How far `current` moved from `previous`, as a percentage to one decimal
 * ("12.0", "-4.5"). Measured against the size of `previous`, so climbing out of
 * a loss reads as a rise. Null when there is no earlier figure to compare with:
 * the change from nothing is not a number, and the screen says "New" instead.
 */
export function percentChange(current: Prisma.Decimal, previous: Prisma.Decimal): string | null {
  if (previous.isZero()) return null;
  return current.sub(previous).div(previous.abs()).mul(100).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP).toFixed(1);
}

/** `part` as a percentage of `whole`, to one decimal; null when the whole is nothing, or less: returns can outweigh a day's sales. */
export function percentOf(part: Prisma.Decimal, whole: Prisma.Decimal): string | null {
  if (whole.lte(0)) return null;
  return part.div(whole).mul(100).toDecimalPlaces(1, Prisma.Decimal.ROUND_HALF_UP).toFixed(1);
}
