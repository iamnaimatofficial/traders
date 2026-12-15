import { z } from 'zod';

/**
 * Dashboard request shapes.
 *
 * The chart window is a bounded choice rather than an open number, so a client
 * cannot ask the database to bucket several years of sales into a request that
 * blocks the connection pool.
 */
export const CHART_WINDOWS = [7, 30, 90] as const;

const WINDOW_MESSAGE = `Choose a window of ${CHART_WINDOWS.join(', ')} days.`;

export const chartsQuerySchema = z.object({
  days: z.coerce
    .number()
    .int(WINDOW_MESSAGE)
    .refine((value): value is (typeof CHART_WINDOWS)[number] => CHART_WINDOWS.includes(value as never), {
      message: WINDOW_MESSAGE,
    })
    .default(30),
  /** How many products the "top selling" chart returns. */
  topProducts: z.coerce.number().int().min(1).max(20, 'At most 20 products.').default(5),
});

export type ChartsQuery = z.infer<typeof chartsQuerySchema>;

/** The Sales, Money, Stock and Customers tabs take only the period. */
export const insightQuerySchema = chartsQuerySchema.pick({ days: true });

export type InsightQuery = z.infer<typeof insightQuerySchema>;
