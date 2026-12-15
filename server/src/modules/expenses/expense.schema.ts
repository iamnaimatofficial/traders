import { z } from 'zod';
import { hasAnyChange, listQuerySchema, nameField, optionalText } from '../../utils/query.js';
import { moneyField } from '../../utils/numeric.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Expense request shapes.
 *
 * An expense is a cost of running the shop — rent, electricity, a tank of fuel.
 * It touches no ledger, no stock and no customer balance, which is why (unlike a
 * payment) it may be edited or removed in place: there is nothing downstream
 * that a reversing record would have to explain.
 *
 * Dates are local calendar dates resolved against the business time zone, the
 * same rule the reports and the dashboard follow, so "this month" covers the
 * month the shop actually traded.
 */

/** Payment method is free text with suggested values, exactly as for payments. */
const paymentMethodField = z
  .string(whenMissing('Payment method is required.'))
  .trim()
  .min(2, 'Payment method must be at least 2 characters.')
  .max(30, 'Payment method must be 30 characters or fewer.');

const localDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a date in YYYY-MM-DD form.');

export const createExpenseSchema = z
  .object({
    categoryId: z.string(whenMissing('Category is required.')).guid('Choose a valid expense category.'),
    amount: moneyField('Amount'),
    /** Optional; defaults to today. Backdating is allowed, a future date is not. */
    date: z.coerce.date().optional(),
    paymentMethod: paymentMethodField,
    /** Links the expense to the method table; see `resolvePaymentMethod`. */
    paymentMethodId: z.string().guid('Choose a valid payment method.').optional(),
    reference: optionalText(100, 'Reference'),
    notes: optionalText(500, 'Notes'),
  })
  .refine((value) => Number(value.amount) > 0, {
    path: ['amount'],
    message: 'Amount must be greater than zero.',
  })
  .refine((value) => !value.date || value.date.getTime() <= Date.now() + 60_000, {
    path: ['date'],
    message: 'The expense date cannot be in the future.',
  });

export const updateExpenseSchema = z
  .object({
    categoryId: z.string().guid('Choose a valid expense category.').optional(),
    amount: moneyField('Amount').optional(),
    date: z.coerce.date().optional(),
    paymentMethod: paymentMethodField.optional(),
    paymentMethodId: z.string().guid('Choose a valid payment method.').optional(),
    reference: optionalText(100, 'Reference'),
    notes: optionalText(500, 'Notes'),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' })
  .refine((value) => value.amount === undefined || Number(value.amount) > 0, {
    path: ['amount'],
    message: 'Amount must be greater than zero.',
  })
  .refine((value) => !value.date || value.date.getTime() <= Date.now() + 60_000, {
    path: ['date'],
    message: 'The expense date cannot be in the future.',
  });

/**
 * Absent dates mean unbounded, matching every other list endpoint here. The
 * *screen* opens on the current month; making the API filter silently would
 * leave no way to ask for the whole history.
 */
export const listExpensesQuerySchema = z.object({
  search: z.string().trim().max(100, 'Search term is too long.').default(''),
  categoryId: z.union([z.string().guid('That category is not valid.'), z.literal('all')]).default('all'),
  dateFrom: localDate.optional(),
  dateTo: localDate.optional(),
  page: z.coerce.number().int().positive('Page must be 1 or greater.').default(1),
  pageSize: z.coerce.number().int().min(1).max(100, 'Page size may not exceed 100.').default(25),
});

/** The profit-and-loss summary takes the range alone. */
export const expenseSummaryQuerySchema = z.object({
  dateFrom: localDate.optional(),
  dateTo: localDate.optional(),
});

// --- Categories -------------------------------------------------------------

export const createExpenseCategorySchema = z.object({
  name: nameField('Category name', { min: 2, max: 60 }),
  active: z.boolean().default(true),
});

export const updateExpenseCategorySchema = z
  .object({
    name: nameField('Category name', { min: 2, max: 60 }).optional(),
    active: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export { listQuerySchema as listExpenseCategoriesQuerySchema };

export type CreateExpenseInput = z.infer<typeof createExpenseSchema>;
export type UpdateExpenseInput = z.infer<typeof updateExpenseSchema>;
export type ListExpensesQuery = z.infer<typeof listExpensesQuerySchema>;
export type ExpenseSummaryQuery = z.infer<typeof expenseSummaryQuerySchema>;
export type CreateExpenseCategoryInput = z.infer<typeof createExpenseCategorySchema>;
export type UpdateExpenseCategoryInput = z.infer<typeof updateExpenseCategorySchema>;
