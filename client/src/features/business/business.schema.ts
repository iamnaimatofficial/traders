import { z } from 'zod';

/** Mirrors the server's `updateBusinessSchema`, including its wording. */
export const businessFormSchema = z.object({
  name: z
    .string()
    .trim()
    .min(2, 'Business name must be at least 2 characters.')
    .max(150, 'Business name must be 150 characters or fewer.'),
  address: z.string().trim().max(500, 'Address must be 500 characters or fewer.'),
  phone: z.string().trim().max(50, 'Phone number must be 50 characters or fewer.'),
  invoicePrefix: z
    .string()
    .trim()
    .min(1, 'Invoice prefix is required.')
    .max(12, 'Invoice prefix must be 12 characters or fewer.')
    .regex(/^[A-Za-z0-9-/]+$/, 'Invoice prefix may contain letters, numbers, hyphens and slashes only.'),
  currency: z.string().trim().min(1, 'Currency is required.').max(8, 'Currency must be 8 characters or fewer.'),
  timezone: z
    .string()
    .trim()
    .min(1, 'Time zone is required.')
    .max(64, 'Time zone must be 64 characters or fewer.'),
  defaultPaymentMethod: z
    .string()
    .trim()
    .min(2, 'Default payment method must be at least 2 characters.')
    .max(30, 'Default payment method must be 30 characters or fewer.'),
  lowStockThreshold: z.coerce
    .number({ invalid_type_error: 'Low stock threshold must be a number.' })
    .nonnegative('Low stock threshold cannot be negative.'),
  /** Empty string means "no default"; the server stores null. */
  defaultCustomerTypeId: z.string(),
  invoiceNote: z.string().trim().max(300, 'Invoice note must be 300 characters or fewer.'),
});

export type BusinessFormValues = z.infer<typeof businessFormSchema>;
