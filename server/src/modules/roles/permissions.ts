/**
 * The permission catalogue.
 *
 * Permissions live in code, not in a table of their own. A permission only
 * means anything because some route checks it, so the list of real permissions
 * is exactly the list the code enforces — a row for a permission nothing checks
 * would be a lie, and a check with no row would be unreachable. Roles are data;
 * what a permission *is* is not.
 *
 * `RolePermission` rows therefore hold keys from this file, validated on write.
 * Adding a capability means adding a key here and checking it on a route; the
 * roles that should hold it are then configured by an administrator, not by a
 * deployment.
 */

export const PERMISSIONS = {
  // --- Selling ------------------------------------------------------------
  INVOICES_VIEW: 'invoices.view',
  INVOICES_CREATE: 'invoices.create',
  /** Cancelling reverses stock and the ledger, which is why it is its own key. */
  INVOICES_CANCEL: 'invoices.cancel',
  RETURNS_VIEW: 'returns.view',
  /** Taking goods back, which can hand out cash and lower a balance. */
  RETURNS_CREATE: 'returns.create',
  RETURNS_CANCEL: 'returns.cancel',
  /**
   * Marks the holder as an order booker: someone who works a round, and who can
   * be given area routes and named on the invoices and challans they raise.
   */
  ORDERS_BOOK: 'orders.book',
  /** Checking booked orders: changing, approving and rejecting them. */
  BOOKINGS_REVIEW: 'bookings.review',

  // --- Money --------------------------------------------------------------
  PAYMENTS_VIEW: 'payments.view',
  /** Receiving from a customer. */
  PAYMENTS_RECEIVE: 'payments.receive',
  /** Paying a supplier — money leaving the business. */
  PAYMENTS_PAY_SUPPLIER: 'payments.pay-supplier',
  CREDITS_VIEW: 'credits.view',
  CREDITS_ADJUST: 'credits.adjust',
  EXPENSES_VIEW: 'expenses.view',
  EXPENSES_MANAGE: 'expenses.manage',
  /** Counting the drawer, which can set cash in hand. */
  CASH_COUNT: 'cash.count',

  // --- Recovery -----------------------------------------------------------
  RECOVERY_VIEW: 'recovery.view',
  RECOVERY_AREAS_MANAGE: 'recovery.areas.manage',

  // --- Records ------------------------------------------------------------
  CUSTOMERS_MANAGE: 'customers.manage',
  PRODUCTS_MANAGE: 'products.manage',
  SUPPLIERS_VIEW: 'suppliers.view',
  SUPPLIERS_MANAGE: 'suppliers.manage',
  STOCK_VIEW: 'stock.view',
  /** Recording a movement by hand, outside a sale. */
  STOCK_RECORD: 'stock.record',
  /** Categories, customer types and units — the configurable lists. */
  REFERENCE_MANAGE: 'reference.manage',

  // --- Insight ------------------------------------------------------------
  DASHBOARD_VIEW: 'dashboard.view',
  REPORTS_VIEW: 'reports.view',
  /** Cost prices, stock value at cost and profit. Without it the server leaves them out. */
  COSTS_VIEW: 'costs.view',

  /** Where the order bookers are during their working day. */
  STAFF_LOCATE: 'staff.locate',

  // --- Payroll ------------------------------------------------------------
  /** Read pay, deductions and payslips for the whole staff. */
  PAYROLL_VIEW: 'payroll.view',
  /** Set salaries and standing deductions, make payslips, and record them paid. */
  PAYROLL_MANAGE: 'payroll.manage',

  // --- WhatsApp -----------------------------------------------------------
  /**
   * Link or unlink the shop's WhatsApp account and change how it sends. Whoever
   * holds this controls a login that can message every customer as the shop.
   */
  WHATSAPP_MANAGE: 'whatsapp.manage',
  /** Send an invoice, a statement or a message to a customer, and read the send log. */
  WHATSAPP_SEND: 'whatsapp.send',

  // --- Administration -----------------------------------------------------
  USERS_MANAGE: 'users.manage',
  ROLES_MANAGE: 'roles.manage',
  BUSINESS_MANAGE: 'business.manage',
} as const;

export type Permission = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

/**
 * The catalogue, grouped for the role editor.
 *
 * The description is what an administrator reads when deciding whether to grant
 * something, so it says what the holder will be able to *do*, not what the key
 * is called.
 */
export interface PermissionDescriptor {
  key: Permission;
  label: string;
  description: string;
}

export interface PermissionGroup {
  group: string;
  permissions: PermissionDescriptor[];
}

export const PERMISSION_CATALOGUE: PermissionGroup[] = [
  {
    group: 'Selling',
    permissions: [
      { key: PERMISSIONS.INVOICES_VIEW, label: 'View invoices', description: 'Open the sales invoice list and any invoice on it.' },
      { key: PERMISSIONS.INVOICES_CREATE, label: 'Create invoices', description: 'Record a sale, taking stock off the shelf.' },
      { key: PERMISSIONS.INVOICES_CANCEL, label: 'Cancel invoices', description: 'Reverse a posted sale, returning its stock and ledger entries.' },
      { key: PERMISSIONS.RETURNS_VIEW, label: 'View returns', description: 'See what customers brought back, and print a return note.' },
      {
        key: PERMISSIONS.RETURNS_CREATE,
        label: 'Make returns',
        description: 'Take goods back from a customer, for cash or off their balance.',
      },
      { key: PERMISSIONS.RETURNS_CANCEL, label: 'Cancel returns', description: 'Undo a return: its stock, the customer’s balance and the cash.' },
      {
        key: PERMISSIONS.ORDERS_BOOK,
        label: 'Book orders on a route',
        description: 'Marks this role as an order booker. Users holding it can be assigned area routes and can take orders, which the office checks before they become sales.',
      },
      {
        key: PERMISSIONS.BOOKINGS_REVIEW,
        label: 'Check booked orders',
        description: 'See every booked order, change or reject it, and turn it into a sale. Approving also needs Create invoices.',
      },
    ],
  },
  {
    group: 'Money',
    permissions: [
      { key: PERMISSIONS.PAYMENTS_VIEW, label: 'View payments', description: 'See the payment log and customer or supplier balances.' },
      { key: PERMISSIONS.PAYMENTS_RECEIVE, label: 'Receive customer payments', description: 'Record money taken from a customer.' },
      { key: PERMISSIONS.PAYMENTS_PAY_SUPPLIER, label: 'Pay suppliers', description: 'Record money paid out to a supplier.' },
      { key: PERMISSIONS.CREDITS_VIEW, label: 'View ledgers', description: 'Read a customer or supplier ledger in full.' },
      { key: PERMISSIONS.CREDITS_ADJUST, label: 'Adjust balances', description: 'Post a correcting entry against a customer or supplier balance.' },
      { key: PERMISSIONS.EXPENSES_VIEW, label: 'View expenses', description: 'See recorded expenses and the profit left after them.' },
      { key: PERMISSIONS.EXPENSES_MANAGE, label: 'Manage expenses', description: 'Record, edit and delete expenses and their categories.' },
      {
        key: PERMISSIONS.CASH_COUNT,
        label: 'Count cash',
        description: 'Count the notes in the drawer, see earlier counts, and set cash in hand to what was counted.',
      },
    ],
  },
  {
    group: 'Recovery',
    permissions: [
      { key: PERMISSIONS.RECOVERY_VIEW, label: 'View recovery challans', description: 'Build and print the round sheet for an area.' },
      { key: PERMISSIONS.RECOVERY_AREAS_MANAGE, label: 'Manage areas and routes', description: 'Create areas, set their route day, and assign them to order bookers.' },
    ],
  },
  {
    group: 'Records',
    permissions: [
      { key: PERMISSIONS.CUSTOMERS_MANAGE, label: 'Manage customers', description: 'Add and edit customers, including their credit limit and area.' },
      { key: PERMISSIONS.PRODUCTS_MANAGE, label: 'Manage products', description: 'Add and edit the catalogue, its units and its prices.' },
      { key: PERMISSIONS.SUPPLIERS_VIEW, label: 'View suppliers', description: 'See the supplier list and their balances.' },
      { key: PERMISSIONS.SUPPLIERS_MANAGE, label: 'Manage suppliers', description: 'Add and edit suppliers.' },
      { key: PERMISSIONS.STOCK_VIEW, label: 'View stock', description: 'See stock levels and movement history.' },
      { key: PERMISSIONS.STOCK_RECORD, label: 'Record stock movements', description: 'Adjust stock by hand, outside a sale.' },
      { key: PERMISSIONS.REFERENCE_MANAGE, label: 'Manage reference data', description: 'Categories, customer types and units of measure.' },
    ],
  },
  {
    group: 'Insight',
    permissions: [
      { key: PERMISSIONS.DASHBOARD_VIEW, label: 'View the dashboard', description: 'The landing page: takings, profit, stock health.' },
      { key: PERMISSIONS.REPORTS_VIEW, label: 'View reports', description: 'Run and export the reports.' },
      {
        key: PERMISSIONS.COSTS_VIEW,
        label: 'See cost prices and profit',
        description: 'Cost prices, stock value at cost, what deliveries cost, supplier statements and profit. Without it these are hidden.',
      },
      {
        key: PERMISSIONS.STAFF_LOCATE,
        label: 'See staff on the map',
        description: 'Where each order booker is during their working day, the way they went, and the shops they called at. Location is private: grant this only to whoever manages the round.',
      },
    ],
  },
  {
    group: 'Payroll',
    permissions: [
      {
        key: PERMISSIONS.PAYROLL_VIEW,
        label: 'View payroll',
        description: 'See every employee’s salary, deductions and payslips, and print a payslip. Pay is private: grant this only to whoever runs payroll.',
      },
      {
        key: PERMISSIONS.PAYROLL_MANAGE,
        label: 'Manage payroll',
        description: 'Set salaries and standing deductions, create payslips with bonuses, commission and deductions, and mark them paid.',
      },
    ],
  },
  {
    group: 'WhatsApp',
    permissions: [
      {
        key: PERMISSIONS.WHATSAPP_MANAGE,
        label: 'Manage WhatsApp',
        description: 'Link or disconnect the shop’s WhatsApp number and choose what is sent automatically. This controls a login that can message every customer.',
      },
      {
        key: PERMISSIONS.WHATSAPP_SEND,
        label: 'Send on WhatsApp',
        description: 'Send an invoice, a statement or a message to a customer, and see what has been sent.',
      },
    ],
  },
  {
    group: 'Administration',
    permissions: [
      { key: PERMISSIONS.USERS_MANAGE, label: 'Manage users', description: 'Add users, change their role, and deactivate accounts.' },
      { key: PERMISSIONS.ROLES_MANAGE, label: 'Manage roles', description: 'Create roles and decide what each one may do.' },
      { key: PERMISSIONS.BUSINESS_MANAGE, label: 'Manage business settings', description: 'Business identity, logo, currency and document settings.' },
    ],
  },
];

/** Every valid key, for validating what a role is granted. */
export const ALL_PERMISSIONS: Permission[] = PERMISSION_CATALOGUE.flatMap((group) =>
  group.permissions.map((permission) => permission.key),
);

export function isPermission(value: string): value is Permission {
  return (ALL_PERMISSIONS as string[]).includes(value);
}

/**
 * The roles created at first-run setup.
 *
 * These are starting points, not fixtures: an administrator may rename them,
 * change what Staff can do, or add roles of their own. Only `system` is
 * protected, and only to the extent that the app would break without it —
 * Administrator must keep every permission so the last way in cannot be closed.
 */
export const ADMINISTRATOR_SLUG = 'administrator';
export const ORDER_BOOKER_SLUG = 'order-booker';

export interface SystemRoleSeed {
  slug: string;
  name: string;
  description: string;
  permissions: Permission[];
}

/** Staff keep exactly the capabilities they had before roles became data. */
const STAFF_PERMISSIONS: Permission[] = [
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

/**
 * An order booker works a round: they book orders for the customers on their
 * areas, which the office turns into sales, and collect against them. They make
 * no sale or customer record themselves, and do not touch the catalogue or
 * settings.
 */
const ORDER_BOOKER_PERMISSIONS: Permission[] = [
  PERMISSIONS.ORDERS_BOOK,
  PERMISSIONS.DASHBOARD_VIEW,
  PERMISSIONS.INVOICES_VIEW,
  PERMISSIONS.STOCK_VIEW,
  PERMISSIONS.PAYMENTS_VIEW,
  PERMISSIONS.PAYMENTS_RECEIVE,
  PERMISSIONS.CREDITS_VIEW,
  PERMISSIONS.RECOVERY_VIEW,
];

export const SYSTEM_ROLES: SystemRoleSeed[] = [
  {
    slug: ADMINISTRATOR_SLUG,
    name: 'Administrator',
    description: 'Full access to every part of the system, including users and settings.',
    permissions: ALL_PERMISSIONS,
  },
  {
    slug: 'staff',
    name: 'Staff',
    description: 'Day-to-day counter work: sales, customers, stock and payments.',
    permissions: STAFF_PERMISSIONS,
  },
  {
    slug: ORDER_BOOKER_SLUG,
    name: 'Order Booker',
    description: 'Works assigned area routes: books orders and collects against them in the field.',
    permissions: ORDER_BOOKER_PERMISSIONS,
  },
];
