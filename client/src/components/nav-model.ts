import {
  BarChart3,
  Boxes,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  Landmark,
  LayoutDashboard,
  MapPinned,
  Package,
  Banknote,
  Receipt,
  ReceiptText,
  Undo2,
  Route,
  Settings,
  Truck,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { PERMISSIONS } from '@/features/auth/permissions';
import type { Permission } from '@/features/auth/permissions';

/**
 * The navigation model.
 *
 * Declared once and consumed by three surfaces — the sidebar, the header
 * breadcrumb and the command palette — so a destination cannot exist in one and
 * be missing from another.
 *
 * `available: false` marks a destination whose backend arrives in a later phase.
 * Such an item is listed but not clickable rather than linking to an empty
 * screen: the plan forbids exposing an action with no implemented behaviour.
 * Nothing is currently unavailable, but the convention is kept because it is the
 * rule the next phase will need.
 */
export interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  /**
   * Hide the destination unless the user holds one of these. Absent means every
   * signed-in user sees it.
   *
   * Permissions, not roles: a business may call its roles anything, and the
   * sidebar has no business knowing the names.
   */
  anyOf?: Permission[];
  /** Left out for a role that books orders and does nothing else. */
  notForBookingOnly?: boolean;
  available: boolean;
  /** Extra terms the command palette should match on, beyond the label. */
  keywords?: string[];
  /** A live count shown beside the label in the sidebar. */
  badge?: 'recoveryAttention' | 'pendingBookings';
}

export interface NavGroup {
  id: string;
  /** `null` renders no heading — used for the single-item landing group. */
  label: string | null;
  items: NavItem[];
  /** Kept at the foot of the sidebar, below the list that scrolls, with no heading. */
  pinned?: boolean;
}

/**
 * Ten flat items are more than a person can scan as one list, so they are
 * grouped by what the operator is doing: moving money, maintaining records, or
 * looking at the business. Settings sits alone at the end because it is the one
 * destination you visit deliberately rather than in the course of work.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: 'overview',
    label: null,
    items: [
      {
        to: '/',
        label: 'Dashboard',
        icon: LayoutDashboard,
        anyOf: [PERMISSIONS.DASHBOARD_VIEW],
        available: true,
        keywords: ['home', 'overview'],
      },
    ],
  },
  {
    id: 'operations',
    label: 'Operations',
    items: [
      {
        to: '/order-booking',
        label: 'Book order',
        icon: ClipboardList,
        anyOf: [PERMISSIONS.ORDERS_BOOK],
        available: true,
        keywords: ['order', 'booking', 'booker'],
      },
      {
        to: '/bookings',
        label: 'Booked orders',
        icon: ClipboardCheck,
        anyOf: [PERMISSIONS.BOOKINGS_REVIEW],
        available: true,
        badge: 'pendingBookings',
        keywords: ['order', 'booking', 'approve', 'confirm'],
      },
      {
        to: '/staff-map',
        label: 'Staff map',
        icon: MapPinned,
        anyOf: [PERMISSIONS.STAFF_LOCATE],
        available: true,
        keywords: ['gps', 'location', 'tracking', 'booker', 'where', 'route', 'visit'],
      },
      {
        to: '/sales-invoices',
        label: 'Sales invoices',
        icon: ReceiptText,
        anyOf: [PERMISSIONS.INVOICES_VIEW],
        available: true,
        keywords: ['sell', 'sale', 'bill', 'invoice'],
      },
      {
        to: '/sales-returns',
        label: 'Sales returns',
        icon: Undo2,
        anyOf: [PERMISSIONS.RETURNS_VIEW],
        available: true,
        keywords: ['return', 'refund', 'damaged', 'expired', 'credit note'],
      },
      {
        to: '/payments',
        label: 'Payments & credits',
        icon: CircleDollarSign,
        anyOf: [PERMISSIONS.PAYMENTS_VIEW],
        available: true,
        keywords: ['receive', 'pay', 'ledger', 'balance', 'receivable', 'payable'],
      },
      {
        to: '/bank-accounts',
        label: 'Bank accounts',
        icon: Landmark,
        anyOf: [PERMISSIONS.PAYMENTS_VIEW],
        available: true,
        keywords: ['bank', 'account', 'iban', 'transfer'],
      },
      {
        to: '/stock',
        label: 'Stock',
        icon: Boxes,
        anyOf: [PERMISSIONS.STOCK_VIEW],
        available: true,
        keywords: ['inventory', 'movement'],
      },
      {
        to: '/expenses',
        label: 'Expenses',
        icon: Receipt,
        anyOf: [PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE],
        available: true,
        keywords: ['cost', 'rent', 'salary', 'bill', 'overhead', 'net profit'],
      },
      {
        to: '/recovery',
        label: 'Recovery',
        icon: Route,
        anyOf: [PERMISSIONS.RECOVERY_VIEW],
        available: true,
        badge: 'recoveryAttention',
        keywords: ['challan', 'collection', 'area', 'round', 'route', 'outstanding', 'recovery'],
      },
    ],
  },
  {
    id: 'records',
    label: 'Records',
    items: [
      {
        to: '/customers',
        label: 'Customers',
        icon: Users,
        // Order bookers read their own customers here; adding and editing stay hidden.
        anyOf: [PERMISSIONS.CUSTOMERS_MANAGE, PERMISSIONS.ORDERS_BOOK],
        // With nothing but booking, customers are picked on the order itself.
        notForBookingOnly: true,
        available: true,
        keywords: ['client', 'buyer'],
      },
      {
        to: '/products',
        label: 'Products',
        icon: Package,
        anyOf: [PERMISSIONS.PRODUCTS_MANAGE, PERMISSIONS.INVOICES_CREATE, PERMISSIONS.STOCK_VIEW],
        available: true,
        keywords: ['catalogue', 'item', 'sku'],
      },
      {
        to: '/suppliers',
        label: 'Suppliers',
        icon: Truck,
        anyOf: [PERMISSIONS.SUPPLIERS_VIEW, PERMISSIONS.SUPPLIERS_MANAGE],
        available: true,
        keywords: ['vendor'],
      },
      {
        to: '/payroll',
        label: 'Payroll',
        icon: Banknote,
        anyOf: [PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_MANAGE],
        available: true,
        keywords: ['salary', 'salaries', 'payslip', 'wages', 'employee', 'staff', 'deduction', 'bonus', 'commission'],
      },
    ],
  },
  {
    id: 'analysis',
    label: 'Analysis',
    items: [
      {
        to: '/reports',
        label: 'Reports',
        icon: BarChart3,
        anyOf: [PERMISSIONS.REPORTS_VIEW],
        available: true,
        keywords: ['export', 'profit', 'pdf', 'excel'],
      },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    pinned: true,
    items: [
      {
        to: '/settings',
        label: 'Settings',
        icon: Settings,
        anyOf: [PERMISSIONS.BUSINESS_MANAGE, PERMISSIONS.USERS_MANAGE, PERMISSIONS.ROLES_MANAGE, PERMISSIONS.REFERENCE_MANAGE],
        available: true,
        keywords: ['business', 'users', 'roles', 'permissions', 'categories', 'password', 'logo', 'timezone'],
      },
    ],
  },
];

/** Whether someone holding these permissions is offered this destination. */
export function canOpen(item: NavItem, granted: readonly string[]): boolean {
  if (item.notForBookingOnly && granted.every((permission) => permission === PERMISSIONS.ORDERS_BOOK)) return false;
  return !item.anyOf || item.anyOf.some((permission) => granted.includes(permission));
}

/** Every item the current user may see, flattened. */
export function visibleItems(canSee: (item: NavItem) => boolean): NavItem[] {
  return NAV_GROUPS.flatMap((group) => group.items).filter(canSee);
}

export interface Crumb {
  label: string;
  /** Absent on the final crumb, which is the current location. */
  to?: string;
}

/**
 * The trail for a pathname, resolved against the nav model.
 *
 * Matches the longest `to` that prefixes the path, so a detail route such as
 * `/sales-invoices/:id` still resolves to its list. The detail record itself is
 * deliberately not a crumb — the page's own heading already names it, and
 * fetching the record here just to label a breadcrumb would couple the shell to
 * every feature's API.
 */
export function crumbsFor(pathname: string): Crumb[] {
  if (pathname === '/') return [{ label: 'Dashboard' }];
  // Reached from the person at the foot of the sidebar, not from its list.
  if (pathname === '/profile' || pathname.startsWith('/profile/')) return [{ label: 'Profile' }];

  for (const group of NAV_GROUPS) {
    for (const item of group.items) {
      if (item.to === '/') continue;
      if (pathname !== item.to && !pathname.startsWith(`${item.to}/`)) continue;

      const trail: Crumb[] = group.label ? [{ label: group.label }] : [];
      const isDeeper = pathname !== item.to;
      trail.push(isDeeper ? { label: item.label, to: item.to } : { label: item.label });
      return trail;
    }
  }

  return [];
}
