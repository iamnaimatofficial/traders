import { z } from 'zod';
import type { ZodRawShape } from 'zod';
import { whenMissing } from './zod-messages.js';

/**
 * Shared request-shape helpers for list and detail endpoints.
 *
 * Every list endpoint is paginated and every page size is capped, so no client
 * can ask the API to load an entire table into memory.
 */

export const idParamSchema = z.object({
  id: z.string().guid('That record identifier is not valid.'),
});

export type IdParam = z.infer<typeof idParamSchema>;

/** Trims a string and turns blank input into `null`, keeping text columns clean. */
export function optionalText(max: number, label: string) {
  return z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer.`)
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional();
}

/** A required, trimmed name-like field. */
export function nameField(label: string, { min = 2, max = 150 }: { min?: number; max?: number } = {}) {
  return z
    .string(whenMissing(`${label} is required.`))
    .trim()
    .min(min, `${label} must be at least ${min} characters.`)
    .max(max, `${label} must be ${max} characters or fewer.`);
}

/**
 * A calendar date as the date picker sends it: `yyyy-mm-dd`.
 *
 * Deliberately a string rather than `z.coerce.date()`. A coerced date is a UTC
 * instant, and a list filtered by "2 September" has to mean 2 September in the
 * shop — a day that starts hours before UTC midnight in Karachi. The string is
 * carried to the query, where `localDateBounds` resolves it in the business time
 * zone, which is the rule the dashboard and the reports already follow.
 */
export const localDateField = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in YYYY-MM-DD form.');

/**
 * Narrow a list to one recovery route.
 *
 * `all` leaves it unfiltered and `none` finds what no route covers — the bucket a
 * collector reconciles once the rounds are done. Anything else must be a route id.
 */
export const routeFilterField = z
  .union([z.string().guid('That route is not valid.'), z.literal('all'), z.literal('none')])
  .default('all');

/** A `pageSize` of 1 to `max`, 25 when not given. */
export function pageSizeField(max: number) {
  return z.coerce
    .number()
    .int()
    .min(1, 'Page size must be at least 1.')
    .max(max, `Page size may not exceed ${max}.`)
    .default(25);
}

/**
 * The largest page the customer and product lists hand out, for a picker that holds the
 * whole active list: the sale screen searches it, and sells from it offline.
 *
 * At 100 a page, the picker read a shop's customers and products as one request per hundred,
 * and read the products again after every sale (they show stock). Each request counts against
 * the rate limit, so a busy counter spent most of its allowance on that. 2,000 is the ceiling
 * the pickers always had (20 pages of 100), now in one request.
 */
export const PICKER_PAGE_SIZE = 2000;

const baseListShape = {
  search: z.string().trim().max(100, 'Search term is too long.').default(''),
  /** `all` is the default so a screen decides its own filtering, not the API. */
  status: z.enum(['active', 'inactive', 'all']).default('all'),
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: pageSizeField(100),
};

export const listQuerySchema = z.object(baseListShape);
export type ListQuery = z.infer<typeof listQuerySchema>;

/** Extends the standard list query with resource-specific filters. */
export function listQuerySchemaWith<T extends ZodRawShape>(extra: T) {
  return z.object({ ...baseListShape, ...extra });
}

/** Translates the `status` filter into a Prisma `active` condition. */
export function activeFilter(status: ListQuery['status']): { active?: boolean } {
  return status === 'all' ? {} : { active: status === 'active' };
}

/** Builds a case-insensitive OR search across the given columns. */
export function searchFilter<T extends string>(search: string, fields: readonly T[]) {
  if (!search) return {};
  return {
    OR: fields.map((field) => ({ [field]: { contains: search, mode: 'insensitive' as const } })),
  };
}

/** Offset for the requested page. */
export function skipFor(query: Pick<ListQuery, 'page' | 'pageSize'>): number {
  return (query.page - 1) * query.pageSize;
}

/**
 * Guard for partial-update schemas.
 *
 * Counts fields that carry a value rather than keys that happen to be present:
 * a schema whose transform emits an `undefined` key would otherwise defeat a
 * plain `Object.keys(...).length > 0` check and let an empty body through.
 */
export function hasAnyChange(value: Record<string, unknown>): boolean {
  return Object.values(value).some((entry) => entry !== undefined);
}

/**
 * Asks for the document as base64 inside a JSON envelope instead of as a file.
 *
 * The escape hatch from download-manager extensions: a response typed
 * `application/pdf` is claimed by IDM's advanced integration before the page
 * ever sees it, whatever the disposition and whether or not the request came
 * from `fetch()`. JSON is not a file type, so nothing intercepts it.
 */
export const documentEncodingSchema = z.object({
  encoding: z.union([z.literal('base64'), z.literal('binary')]).optional(),
});
