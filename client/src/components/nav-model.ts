import {
  BarChart3,
  Boxes,
  CircleDollarSign,
  LayoutDashboard,
  Package,
  Receipt,
  ReceiptText,
  Route,
  Settings,
  Truck,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { UserRole } from '@/features/auth/auth.api';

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
  roles?: UserRole[];
  available: boolean;
  /** Extra terms the command palette should match on, beyond the label. */
  keywords?: string[];
}

export interface NavGroup {
  id: string;
  /** `null` renders no heading — used for the single-item landing group. */
  label: string | null;
  items: NavItem[];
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
    items: [{ to: '/', label: 'Dashboard', icon: LayoutDashboard, available: true, keywords: ['home', 'overview'] }],
  },
  {
    id: 'operations',
    label: 'Operations',
    items: [
      {
        to: '/sales-invoices',
        label: 'Sales invoices',
        icon: ReceiptText,
        available: true,
        keywords: ['sell', 'sale', 'bill', 'invoice'],
      },
      {
        to: '/payments',
        label: 'Payments & credits',
        icon: CircleDollarSign,
        available: true,
        keywords: ['receive', 'pay', 'ledger', 'balance', 'receivable', 'payable'],
      },
      { to: '/stock', label: 'Stock', icon: Boxes, available: true, keywords: ['inventory', 'movement'] },
      {
        to: '/expenses',
        label: 'Expenses',
        icon: Receipt,
        available: true,
        keywords: ['cost', 'rent', 'salary', 'bill', 'overhead', 'net profit'],
      },
      {
        to: '/recovery',
        label: 'Recovery',
        icon: Route,
        available: true,
        keywords: ['challan', 'collection', 'area', 'round', 'route', 'outstanding', 'recovery'],
      },
    ],
  },
  {
    id: 'records',
    label: 'Records',
    items: [
      { to: '/customers', label: 'Customers', icon: Users, available: true, keywords: ['client', 'buyer'] },
      { to: '/products', label: 'Products', icon: Package, available: true, keywords: ['catalogue', 'item', 'sku'] },
      { to: '/suppliers', label: 'Suppliers', icon: Truck, available: true, keywords: ['vendor'] },
    ],
  },
  {
    id: 'analysis',
    label: 'Analysis',
    items: [
      { to: '/reports', label: 'Reports', icon: BarChart3, available: true, keywords: ['export', 'profit', 'pdf', 'excel'] },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    items: [
      {
        to: '/settings',
        label: 'Settings',
        icon: Settings,
        roles: ['ADMIN'],
        available: true,
        keywords: ['business', 'users', 'categories', 'password', 'logo', 'timezone'],
      },
    ],
  },
];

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
