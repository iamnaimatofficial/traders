import { z } from 'zod';
import { hasAnyChange, optionalText } from '../../utils/query.js';
import { moneyField } from '../../utils/numeric.js';
import { whenMissing } from '../../utils/zod-messages.js';

/**
 * Payroll request shapes.
 *
 * A payslip is built from a list of *lines*: bonuses, commission and allowances
 * (added to pay) and deductions (taken off it). The caller sends the whole list and
 * the server works out every total — a payslip carries a signature, and nobody
 * should be able to post their own arithmetic onto it.
 */

export const LINE_KINDS = ['BONUS', 'COMMISSION', 'ALLOWANCE', 'DEDUCTION'] as const;
export type LineKind = (typeof LINE_KINDS)[number];

/** One payslip fits on one page: its lines are capped so it always does. */
export const MAX_LINES = 24;

const titleField = z
  .string(whenMissing('A title is required.'))
  .trim()
  .min(2, 'The title must be at least 2 characters.')
  .max(80, 'The title must be 80 characters or fewer.');

/**
 * Above zero — checked with `Number`, which answers false for anything that is not a
 * number, rather than a decimal parse that throws on it. `moneyField` has already
 * reported a malformed amount; this must not turn that into a server error.
 */
const abovezero = (value: unknown): boolean => typeof value === 'string' && Number(value) > 0;

const amountField = moneyField('Amount').refine(abovezero, { message: 'Enter an amount above zero.' });

const monthField = z
  .string(whenMissing('Choose the month.'))
  .regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Use a month in YYYY-MM form.');

export const monthQuerySchema = z.object({ month: monthField.optional() });

export const lineSchema = z.object({
  kind: z.enum(LINE_KINDS, { error: 'Choose bonus, commission, allowance or deduction.' }),
  title: titleField,
  amount: amountField,
});

const linesField = z.array(lineSchema).max(MAX_LINES, `A payslip can carry at most ${MAX_LINES} lines.`);

export const createPayslipSchema = z.object({
  userId: z.string(whenMissing('Choose an employee.')).guid('Choose a valid employee.'),
  month: monthField,
  lines: linesField.default([]),
  notes: optionalText(500, 'Notes'),
});

export const updatePayslipSchema = z
  .object({
    lines: linesField.optional(),
    notes: optionalText(500, 'Notes'),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export const payPayslipSchema = z.object({
  paymentMethod: z
    .string(whenMissing('Payment method is required.'))
    .trim()
    .min(2, 'Payment method must be at least 2 characters.')
    .max(30, 'Payment method must be 30 characters or fewer.'),
  paymentMethodId: z.string().guid('Choose a valid payment method.').optional(),
  /** Defaults to now. Backdating is allowed; a future date is not. */
  paidAt: z.coerce.date().optional(),
  reference: optionalText(100, 'Reference'),
});

export const cancelPayslipSchema = z.object({
  reason: optionalText(200, 'Reason'),
});

export const deductionSchema = z.object({
  title: titleField,
  amount: amountField,
});

export const updateDeductionSchema = z
  .object({
    title: titleField.optional(),
    amount: amountField.optional(),
    active: z.boolean().optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' });

export const salarySchema = z.object({
  salary: moneyField('Salary').refine(abovezero, { message: 'Enter a salary above zero.' }),
});

export const listPayslipsQuerySchema = z.object({
  month: monthField.optional(),
  status: z.enum(['all', 'UNPAID', 'PAID', 'CANCELLED']).default('all'),
  userId: z.string().guid('Choose a valid employee.').optional(),
  search: z.string().trim().max(100).default(''),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const payslipPdfQuerySchema = z.object({
  download: z
    .union([z.literal('true'), z.literal('false')])
    .optional()
    .transform((value) => value === 'true'),
  encoding: z.enum(['base64']).optional(),
});

export const draftQuerySchema = z.object({ month: monthField });

export type CreatePayslipInput = z.infer<typeof createPayslipSchema>;
export type UpdatePayslipInput = z.infer<typeof updatePayslipSchema>;
export type PayPayslipInput = z.infer<typeof payPayslipSchema>;
export type PayslipLineInput = z.infer<typeof lineSchema>;
export type ListPayslipsQuery = z.infer<typeof listPayslipsQuerySchema>;
