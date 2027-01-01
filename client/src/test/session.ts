import { PERMISSIONS } from '@/features/auth/permissions';
import type { Permission } from '@/features/auth/permissions';
import type { AuthenticatedUser } from '@/features/auth/auth.api';

/**
 * Signed-in users for tests.
 *
 * Screens gate on permissions, so a fixture has to carry a permission list —
 * a role name would prove nothing, since nothing in the application reads one.
 * These two grants mirror the roles the server seeds, so a test that says
 * "staff cannot cancel an invoice" is asserting against the same set a real
 * Staff user is created with.
 */

export const ADMINISTRATOR_PERMISSIONS: Permission[] = Object.values(PERMISSIONS);

/** Day-to-day counter work: sell, take payment, keep the records. */
export const STAFF_PERMISSIONS: Permission[] = [
  PERMISSIONS.DASHBOARD_VIEW,
  PERMISSIONS.INVOICES_VIEW,
  PERMISSIONS.INVOICES_CREATE,
  PERMISSIONS.RETURNS_VIEW,
  PERMISSIONS.RETURNS_CREATE,
  PERMISSIONS.BOOKINGS_REVIEW,
  PERMISSIONS.CUSTOMERS_MANAGE,
  PERMISSIONS.PRODUCTS_MANAGE,
  PERMISSIONS.SUPPLIERS_VIEW,
  PERMISSIONS.STOCK_VIEW,
  PERMISSIONS.PAYMENTS_VIEW,
  PERMISSIONS.PAYMENTS_RECEIVE,
  PERMISSIONS.CREDITS_VIEW,
  PERMISSIONS.EXPENSES_VIEW,
  PERMISSIONS.CASH_COUNT,
  PERMISSIONS.RECOVERY_VIEW,
  PERMISSIONS.REPORTS_VIEW,
  PERMISSIONS.COSTS_VIEW,
];

/** Field work: books orders on a round and collects against it. */
export const ORDER_BOOKER_PERMISSIONS: Permission[] = [
  PERMISSIONS.ORDERS_BOOK,
  PERMISSIONS.DASHBOARD_VIEW,
  PERMISSIONS.INVOICES_VIEW,
  PERMISSIONS.STOCK_VIEW,
  PERMISSIONS.PAYMENTS_VIEW,
  PERMISSIONS.PAYMENTS_RECEIVE,
  PERMISSIONS.CREDITS_VIEW,
  PERMISSIONS.RECOVERY_VIEW,
];

interface UserOverrides {
  id?: string;
  name?: string;
  /** The phone they sign in with. Null for a user who has only an email. */
  phone?: string | null;
  email?: string | null;
  roleName?: string;
  /** Replaces the grant entirely — for testing a role a business invented. */
  permissions?: Permission[];
}

function build(
  slug: string,
  defaultName: string,
  grant: Permission[],
  overrides: UserOverrides,
): AuthenticatedUser {
  return {
    id: overrides.id ?? 'u1',
    name: overrides.name ?? 'Test User',
    // Both by default: a screen reading either identifier gets a value, and a
    // test about a user who lacks one passes null for it explicitly.
    phone: overrides.phone === undefined ? '03001234567' : overrides.phone,
    email: overrides.email === undefined ? 'user@naimat.test' : overrides.email,
    role: { id: `role-${slug}`, slug, name: overrides.roleName ?? defaultName },
    permissions: overrides.permissions ?? grant,
  };
}

export const administrator = (overrides: UserOverrides = {}): AuthenticatedUser =>
  build('administrator', 'Administrator', ADMINISTRATOR_PERMISSIONS, overrides);

export const staffUser = (overrides: UserOverrides = {}): AuthenticatedUser =>
  build('staff', 'Staff', STAFF_PERMISSIONS, overrides);

export const orderBooker = (overrides: UserOverrides = {}): AuthenticatedUser =>
  build('order-booker', 'Order Booker', ORDER_BOOKER_PERMISSIONS, overrides);
