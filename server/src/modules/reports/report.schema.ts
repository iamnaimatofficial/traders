import { z } from 'zod';
import { documentEncodingSchema } from '../../utils/query.js';

/**
 * Report request shapes.
 *
 * The set of reports is fixed. The plan explicitly rules out a report builder,
 * so each report is a named endpoint with only the filters that are meaningful
 * to it — a customer filter on a stock report would be noise.
 */

export const REPORT_KEYS = [
  'sales-daily',
  'sales-monthly',
  'sales-by-customer',
  'sales-by-product',
  'stock-current',
  'stock-low',
  'stock-movement',
  'purchases',
  'credit-customers',
  'credit-suppliers',
  'profit',
  'expenses',
  'profit-summary',
  'order-booker-performance',
  'cash-book',
  'cash-daily',
] as const;

export type ReportKey = (typeof REPORT_KEYS)[number];

/**
 * Date range shared by the reports that have one.
 *
 * Both bounds are local calendar dates, resolved against the business timezone
 * before they touch a query — the same rule the dashboard follows, so a report
 * for "today" covers the hours the shop actually traded.
 */
const localDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in YYYY-MM-DD form.');

export const dateRangeSchema = z.object({
  dateFrom: localDate.optional(),
  dateTo: localDate.optional(),
});

export const reportQuerySchema = dateRangeSchema.extend({
  search: z.string().trim().max(100).default(''),
  customerId: z.union([z.string().uuid('That customer is not valid.'), z.literal('all')]).default('all'),
  supplierId: z.union([z.string().uuid('That supplier is not valid.'), z.literal('all')]).default('all'),
  productId: z.union([z.string().uuid('That product is not valid.'), z.literal('all')]).default('all'),
  categoryId: z.union([z.string().uuid('That category is not valid.'), z.literal('all')]).default('all'),
  /**
   * Narrowings the two credit reports accept so the Credits screen can export
   * exactly the list it is showing.
   *
   * Deliberately absent from any report's `filters` array: they are not offered
   * as controls on the Reports screen, where the outstanding report means "every
   * non-zero balance". They exist so an export launched from Credits cannot hand
   * the user a different set of rows from the one on their screen — the whole
   * point of running the export through the same builder.
   *
   * `nonzero` is the default and is what the Reports screen has always shown, so
   * adding these leaves that report's output unchanged. The Credits screen's own
   * vocabulary — owing / settled / advance / all — maps across exactly, `all`
   * there meaning every party including those settled to zero.
   */
  balance: z.enum(['nonzero', 'owing', 'settled', 'advance', 'all']).default('nonzero'),
  partyStatus: z.enum(['all', 'active', 'inactive']).default('all'),
  /**
   * The recovery round, for the customer outstanding report.
   *
   * Same reason as `balance` and `partyStatus` above: an export launched from
   * the Credits screen has to return the rows that were on the screen. `all`
   * is the default, so the Reports screen is unchanged.
   */
  areaId: z
    .union([z.string().uuid('That area route is not valid.'), z.literal('all'), z.literal('none')])
    .default('all'),
  /**
   * Reports are read whole — a page of a total is not a total — but the row
   * list still has a ceiling so one request cannot stream an unbounded result.
   */
  limit: z.coerce.number().int().min(1).max(5000, 'A report may return at most 5000 rows.').default(1000),
});

export const reportKeyParamSchema = z.object({
  report: z.enum(REPORT_KEYS, {
    errorMap: () => ({ message: `Unknown report. Choose one of: ${REPORT_KEYS.join(', ')}.` }),
  }),
});

export const exportFormatSchema = z.object({
  format: z.enum(['xlsx', 'pdf'], { errorMap: () => ({ message: 'Choose xlsx or pdf.' }) }),
  /**
   * Whether the document opens in the browser or is saved.
   *
   * Printing wants a preview the viewer can send to a printer; exporting wants a
   * file on disk. Same document, so this is a disposition rather than a second
   * endpoint — and it is a server decision because the header, not the link,
   * decides what the browser does.
   */
  inline: z
    .enum(['true', 'false', '1', '0'])
    .default('false')
    .transform((value) => value === 'true' || value === '1'),
});

export type ReportQuery = z.infer<typeof reportQuerySchema>;
export type DateRangeInput = z.infer<typeof dateRangeSchema>;

/**
 * Export requests carry everything a screen request carries plus the format.
 * Merged rather than validated separately so an export can never be run against
 * a different filter set than the table the user is looking at.
 */
export const reportExportQuerySchema = reportQuerySchema.merge(exportFormatSchema).merge(documentEncodingSchema);

export type ReportExportQuery = z.infer<typeof reportExportQuerySchema>;
