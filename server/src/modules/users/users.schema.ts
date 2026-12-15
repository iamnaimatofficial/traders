import { SalaryType } from '@prisma/client';
import { z } from 'zod';
import {
  addressField,
  cnicField,
  nameField,
  optionalEmailField,
  optionalPhoneField,
  passwordField,
  phoneField,
} from '../auth/auth.schema.js';
import { isPositive, moneyField } from '../../utils/numeric.js';
import { hasAnyChange, listQuerySchemaWith } from '../../utils/query.js';
import { whenMissing } from '../../utils/zod-messages.js';

export { idParamSchema } from '../../utils/query.js';

/**
 * User request shapes.
 *
 * A role is referenced by id, not by name: roles are data now, so the set of
 * valid values is a table rather than something a schema can enumerate. Whether
 * the role exists and is assignable is checked in the service, which is the only
 * place that can ask the database.
 */

export const listUsersQuerySchema = listQuerySchemaWith({
  roleId: z.union([z.string().guid('That role is not valid.'), z.literal('all')]).default('all'),
});

/**
 * The area routes a user works.
 *
 * Only meaningful for an order booker; the service refuses routes for a user
 * whose role cannot book orders, rather than silently storing assignments that
 * would never be used.
 */
const routeIdsField = z
  .array(z.string().guid('That area is not valid.'))
  .max(50, 'A user may hold at most 50 routes.')
  .transform((values) => [...new Set(values)]);

/** A percentage of sales. Bounded at 100 — nobody earns more than the sale. */
const commissionRateField = moneyField('Commission rate').refine(
  (value) => Number(value) <= 100,
  'Commission rate cannot be more than 100%.',
);

/**
 * Backdating a joining date is allowed — the common case for this field is
 * recording somebody who has worked here for years — but a future date is not:
 * it would put a start date in a month that has not happened.
 */
const joiningDateField = z.coerce
  .date()
  .refine((value) => value.getTime() <= Date.now() + 86_400_000, 'The joining date cannot be in the future.');

const payShape = {
  salaryType: z.nativeEnum(SalaryType).default(SalaryType.FIXED),
  salary: moneyField('Salary').default('0'),
  commissionRate: commissionRateField.default('0'),
};

/**
 * Whichever pay figure the chosen type depends on must actually be set.
 *
 * Both columns default to 0 and both are always stored, so without this a user
 * can be saved as "paid by commission" with a commission of zero — a record
 * that looks complete, passes every check, and pays nobody. The error is
 * attached to the field the operator has to fix, not to the form as a whole.
 */
function requirePayForType<T extends { salaryType: SalaryType; salary: string; commissionRate: string }>(
  value: T,
  ctx: z.RefinementCtx,
): void {
  // Only once everything else about the user is right. Zod 4 would run this beside the other
  // field errors, burying "enter a salary" in a form that is wrong in five other places.
  if (ctx.issues.length > 0) return;
  if (value.salaryType === SalaryType.FIXED && !isPositive(value.salary)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['salary'],
      message: 'Enter a salary for a fixed-salary user.',
    });
  }
  if (value.salaryType === SalaryType.COMMISSION && !isPositive(value.commissionRate)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['commissionRate'],
      message: 'Enter a commission rate for a commission-paid user.',
    });
  }
}

export const createUserSchema = z
  .object({
    name: nameField,
    /**
     * Required, unlike `email`. Between the two, one has to be guaranteed —
     * otherwise a user could be created with no way to sign in — and the phone
     * is the one everybody in this trade has.
     */
    phone: phoneField,
    secondaryPhone: optionalPhoneField,
    email: optionalEmailField,
    address: addressField,
    cnic: cnicField,
    /** Defaults to today, which is right for somebody hired today. */
    joiningDate: joiningDateField.optional(),
    password: passwordField,
    roleId: z.string(whenMissing('Choose a role.')).guid('Choose a valid role.'),
    routeIds: routeIdsField.default([]),
    active: z.boolean().default(true),
    ...payShape,
  })
  .superRefine(requirePayForType);

export const updateUserSchema = z
  .object({
    name: nameField.optional(),
    phone: phoneField.optional(),
    secondaryPhone: optionalPhoneField,
    email: optionalEmailField,
    address: addressField,
    cnic: cnicField,
    joiningDate: joiningDateField.optional(),
    password: passwordField.optional(),
    roleId: z.string().guid('Choose a valid role.').optional(),
    /** When present, replaces the user's assigned routes as a set. */
    routeIds: routeIdsField.optional(),
    active: z.boolean().optional(),
    salaryType: z.nativeEnum(SalaryType).optional(),
    salary: moneyField('Salary').optional(),
    commissionRate: commissionRateField.optional(),
  })
  .refine(hasAnyChange, { message: 'No changes were supplied.' })
  .superRefine((value, ctx) => {
    // A partial update may name the type without the figure, or the other way
    // round, so the pair can only be judged when both are known. The service
    // re-checks against what is stored, which is the binding one — this catches
    // the case the operator can still see on screen.
    if (value.salaryType === undefined) return;
    requirePayForType(
      {
        salaryType: value.salaryType,
        salary: value.salary ?? '0',
        commissionRate: value.commissionRate ?? '0',
      },
      ctx,
    );
  });

export type ListUsersQuery = z.infer<typeof listUsersQuerySchema>;
export type CreateUserInput = z.infer<typeof createUserSchema>;
export type UpdateUserInput = z.infer<typeof updateUserSchema>;
