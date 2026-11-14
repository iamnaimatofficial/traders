import { prisma } from '../../config/prisma.js';
import { PERMISSIONS } from '../roles/permissions.js';

/** The lists whose size the settings menu shows beside their names. */
export type SettingsSummaryKey =
  | 'categories'
  | 'customerTypes'
  | 'units'
  | 'expenseCategories'
  | 'paymentMethods'
  | 'bankAccounts'
  | 'recoveryAreas'
  | 'users'
  | 'roles';

export type SettingsSummary = Partial<Record<SettingsSummaryKey, number>>;

/**
 * How many records each settings list holds, for the lists the caller may manage.
 *
 * Every record counts, active or not: the number beside "Units" in the menu is
 * what the Units list shows under All. A list the caller cannot open is left out
 * rather than reported as zero, so the menu never numbers a section it does not
 * offer, and nobody learns how many users or roles exist without being allowed
 * to see them.
 *
 * The rules mirror the screens: the six reference lists need `reference.manage`;
 * bank accounts need `business.manage` as well, because customers are told to pay
 * into them; users and roles need their own permissions.
 */
export async function getSettingsSummary(permissions: ReadonlySet<string>): Promise<SettingsSummary> {
  const reference = permissions.has(PERMISSIONS.REFERENCE_MANAGE);
  const counters: [key: SettingsSummaryKey, allowed: boolean, count: () => Promise<number>][] = [
    ['categories', reference, () => prisma.category.count()],
    ['customerTypes', reference, () => prisma.customerType.count()],
    ['units', reference, () => prisma.unit.count()],
    ['expenseCategories', reference, () => prisma.expenseCategory.count()],
    ['paymentMethods', reference, () => prisma.paymentMethod.count()],
    ['recoveryAreas', reference, () => prisma.recoveryArea.count()],
    ['bankAccounts', reference && permissions.has(PERMISSIONS.BUSINESS_MANAGE), () => prisma.bankAccount.count()],
    ['users', permissions.has(PERMISSIONS.USERS_MANAGE), () => prisma.user.count()],
    ['roles', permissions.has(PERMISSIONS.ROLES_MANAGE), () => prisma.role.count()],
  ];

  const allowed = counters.filter(([, may]) => may);
  const counts = await Promise.all(allowed.map(([, , count]) => count()));
  return Object.fromEntries(allowed.map(([key], index) => [key, counts[index]]));
}
