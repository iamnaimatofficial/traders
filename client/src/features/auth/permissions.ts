/**
 * The permission keys the interface asks about.
 *
 * A deliberate mirror of `server/src/modules/roles/permissions.ts`, not an
 * import: the client is a separate build with no path into the server's source.
 * The strings are the contract between them, and the server is the authority —
 * this file only names the ones some screen actually gates on. A key that
 * drifts fails closed, because `can()` looks for it in the list the server sent
 * and simply will not find it.
 *
 * Nothing here decides anything. Every one of these checks is repeated on the
 * server, which is where access is really granted or refused; hiding a button
 * the user cannot use is a courtesy, not a control.
 */
export const PERMISSIONS = {
  INVOICES_VIEW: 'invoices.view',
  INVOICES_CREATE: 'invoices.create',
  INVOICES_CANCEL: 'invoices.cancel',
  RETURNS_VIEW: 'returns.view',
  RETURNS_CREATE: 'returns.create',
  RETURNS_CANCEL: 'returns.cancel',
  ORDERS_BOOK: 'orders.book',
  BOOKINGS_REVIEW: 'bookings.review',

  PAYMENTS_VIEW: 'payments.view',
  PAYMENTS_RECEIVE: 'payments.receive',
  PAYMENTS_PAY_SUPPLIER: 'payments.pay-supplier',

  CREDITS_VIEW: 'credits.view',
  CREDITS_ADJUST: 'credits.adjust',

  EXPENSES_VIEW: 'expenses.view',
  EXPENSES_MANAGE: 'expenses.manage',
  /** Counting the drawer, which can set cash in hand. */
  CASH_COUNT: 'cash.count',

  RECOVERY_VIEW: 'recovery.view',
  RECOVERY_AREAS_MANAGE: 'recovery.areas.manage',

  CUSTOMERS_MANAGE: 'customers.manage',
  PRODUCTS_MANAGE: 'products.manage',
  SUPPLIERS_VIEW: 'suppliers.view',
  SUPPLIERS_MANAGE: 'suppliers.manage',

  STOCK_VIEW: 'stock.view',
  STOCK_RECORD: 'stock.record',
  REFERENCE_MANAGE: 'reference.manage',

  DASHBOARD_VIEW: 'dashboard.view',
  REPORTS_VIEW: 'reports.view',
  /** Cost prices, stock value at cost and profit. */
  COSTS_VIEW: 'costs.view',
  STAFF_LOCATE: 'staff.locate',

  USERS_MANAGE: 'users.manage',
  ROLES_MANAGE: 'roles.manage',
  BUSINESS_MANAGE: 'business.manage',

  PAYROLL_VIEW: 'payroll.view',
  PAYROLL_MANAGE: 'payroll.manage',

  WHATSAPP_MANAGE: 'whatsapp.manage',
  WHATSAPP_SEND: 'whatsapp.send',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];
