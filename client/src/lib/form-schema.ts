import { z } from 'zod';

/**
 * Form-level building blocks mirroring the server's validation rules, including
 * its wording, so a user sees one consistent message wherever validation runs.
 * The server validates every request independently and its verdict decides.
 */

/** Money as typed into a form: a string, so no float ever represents an amount. */
export function moneyInput(label: string, { required = false }: { required?: boolean } = {}) {
  return z
    .string()
    .trim()
    .refine((value) => (required ? value.length > 0 : true), `${label} is required.`)
    .refine(
      (value) => value.length === 0 || /^\d{1,12}(\.\d{1,2})?$/.test(value),
      `${label} must be an amount of 0 or more, with at most 2 decimal places.`,
    );
}

/** Quantity as typed into a form; three decimal places, matching the schema. */
export function quantityInput(label: string) {
  return z
    .string()
    .trim()
    .refine(
      (value) => value.length === 0 || /^\d{1,11}(\.\d{1,3})?$/.test(value),
      `${label} must be a quantity of 0 or more, with at most 3 decimal places.`,
    );
}

export function requiredText(label: string, { min = 2, max = 150 }: { min?: number; max?: number } = {}) {
  return z
    .string()
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be ${max} characters or fewer.`);
}

export function optionalTextInput(label: string, max: number) {
  return z.string().trim().max(max, `${label} must be ${max} characters or fewer.`);
}

export function requiredSelect(label: string) {
  // `guid`, not `uuid`: the built-in roles, units and categories carry ids that are valid to
  // PostgreSQL but not RFC 4122 (`md5(name)::uuid`), which Zod 4's `uuid` turns away.
  return z.string().guid(`Choose a ${label}.`);
}

/** Blank form text becomes null, matching how the server stores optional columns. */
export const blankToNull = (value: string): string | null => (value.trim() === '' ? null : value.trim());
