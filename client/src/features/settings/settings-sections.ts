import {
  Banknote,
  CreditCard,
  GalleryHorizontalEnd,
  KeyRound,
  Landmark,
  MapPin,
  MessageCircle,
  Printer,
  ReceiptText,
  Route,
  Ruler,
  ShieldCheck,
  ShoppingBag,
  Store,
  Tag,
  UserRound,
  Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { IconTint } from '@/components/ui/icon-chip';
import { PERMISSIONS } from '@/features/auth/permissions';
import type { Permission } from '@/features/auth/permissions';
import type { SummaryKey } from './settings.api';

/** True when the signed-in user holds any of the given permissions. */
export type Can = (...permissions: Permission[]) => boolean;

export interface SettingsAccess {
  can: Can;
  /** The server has WhatsApp switched on. Only ever asked for someone who may manage it. */
  whatsappOn: boolean;
}

export interface SettingsSection {
  /** The last part of the section's address, `/settings/<slug>`. */
  slug: string;
  label: string;
  icon: LucideIcon;
  /** Words Ctrl K matches besides the label, in lower case. */
  keywords: string[];
  /** The number from the settings summary that the menu shows beside it. */
  countKey?: SummaryKey;
  /** Whether this person may use the section at all. */
  allowed: (can: Can) => boolean;
  /** Offered only while the server has WhatsApp switched on. */
  needsWhatsApp?: true;
}

export interface SettingsGroup {
  id: string;
  label: string;
  /** Every section in a group shares its icon colour, so the menu reads as areas. */
  tint: IconTint;
  sections: SettingsSection[];
}

const holds =
  (...permissions: Permission[]) =>
  (can: Can) =>
    can(...permissions);

/** Changing your own password needs nothing beyond being signed in, so this is always offered. */
const ACCOUNT: SettingsSection = {
  slug: 'account',
  label: 'Password and sign-in',
  icon: KeyRound,
  keywords: ['password', 'sign in', 'account'],
  allowed: () => true,
};

/**
 * Every settings section, in menu order.
 *
 * The one list the menu, the routes, Ctrl K and the tests all read, so a section
 * is added, renamed or re-permissioned in exactly one place. Who may open what
 * is unchanged from the tabbed page this replaced; the server enforces the same
 * rules on every request regardless.
 */
export const SETTINGS_GROUPS: SettingsGroup[] = [
  {
    id: 'business',
    label: 'Your business',
    tint: 'emerald',
    sections: [
      {
        slug: 'business',
        label: 'Business details',
        icon: Store,
        keywords: ['business', 'name', 'address', 'phone', 'logo'],
        allowed: holds(PERMISSIONS.BUSINESS_MANAGE),
      },
      {
        slug: 'invoicing',
        label: 'Invoices and printing',
        icon: Printer,
        keywords: ['invoice', 'prefix', 'currency', 'note', 'sku', 'print', 'barcode', 'scanner', 'scan'],
        allowed: holds(PERMISSIONS.BUSINESS_MANAGE),
      },
      {
        slug: 'day-and-cash',
        label: 'Day, stock and cash',
        icon: Banknote,
        keywords: ['time zone', 'timezone', 'low stock', 'opening cash', 'cash', 'default'],
        allowed: holds(PERMISSIONS.BUSINESS_MANAGE),
      },
      {
        slug: 'online-shop',
        label: 'Online shop',
        icon: ShoppingBag,
        keywords: ['online', 'shop', 'website', 'minimum order', 'smallest order', 'featured'],
        // Two parts, each shown to whoever may change it.
        allowed: holds(PERMISSIONS.BUSINESS_MANAGE, PERMISSIONS.PRODUCTS_MANAGE),
      },
      {
        slug: 'shop-banners',
        label: 'Shop banners',
        icon: GalleryHorizontalEnd,
        keywords: ['banner', 'offer', 'promo', 'poster', 'website', 'online shop', 'header', 'advert'],
        allowed: holds(PERMISSIONS.BUSINESS_MANAGE),
      },
    ],
  },
  {
    id: 'lists',
    label: 'Lists',
    tint: 'indigo',
    sections: [
      {
        slug: 'categories',
        label: 'Product categories',
        icon: Tag,
        keywords: ['category'],
        countKey: 'categories',
        allowed: holds(PERMISSIONS.REFERENCE_MANAGE),
      },
      {
        slug: 'customer-types',
        label: 'Customer types',
        icon: Users,
        keywords: ['customer type', 'wholesale'],
        countKey: 'customerTypes',
        allowed: holds(PERMISSIONS.REFERENCE_MANAGE),
      },
      {
        slug: 'units',
        label: 'Units',
        icon: Ruler,
        keywords: ['unit', 'kg', 'pcs', 'carton'],
        countKey: 'units',
        allowed: holds(PERMISSIONS.REFERENCE_MANAGE),
      },
      {
        slug: 'expense-categories',
        label: 'Expense categories',
        icon: ReceiptText,
        keywords: ['expense', 'rent', 'salary'],
        countKey: 'expenseCategories',
        allowed: holds(PERMISSIONS.REFERENCE_MANAGE),
      },
      {
        slug: 'payment-methods',
        label: 'Payment methods',
        icon: CreditCard,
        keywords: ['payment method', 'cash', 'bank'],
        countKey: 'paymentMethods',
        allowed: holds(PERMISSIONS.REFERENCE_MANAGE),
      },
      {
        slug: 'bank-accounts',
        label: 'Bank accounts',
        icon: Landmark,
        keywords: ['bank', 'account'],
        countKey: 'bankAccounts',
        // A reference list, but customers are told to pay into these, so it is
        // business configuration as well.
        allowed: (can) => can(PERMISSIONS.REFERENCE_MANAGE) && can(PERMISSIONS.BUSINESS_MANAGE),
      },
      {
        slug: 'recovery-areas',
        label: 'Recovery areas',
        icon: MapPin,
        keywords: ['area'],
        countKey: 'recoveryAreas',
        allowed: holds(PERMISSIONS.REFERENCE_MANAGE),
      },
    ],
  },
  {
    id: 'people',
    label: 'People and access',
    tint: 'violet',
    sections: [
      {
        slug: 'users',
        label: 'Users',
        icon: UserRound,
        keywords: ['user', 'staff', 'login'],
        countKey: 'users',
        allowed: holds(PERMISSIONS.USERS_MANAGE),
      },
      {
        slug: 'roles',
        label: 'Roles',
        icon: ShieldCheck,
        keywords: ['role', 'permission', 'access'],
        countKey: 'roles',
        allowed: holds(PERMISSIONS.ROLES_MANAGE),
      },
    ],
  },
  {
    id: 'collections',
    label: 'Collections',
    tint: 'amber',
    sections: [
      {
        slug: 'recovery',
        label: 'Recovery reminders',
        icon: Route,
        keywords: ['recovery', 'reminder', 'overdue'],
        allowed: holds(PERMISSIONS.BUSINESS_MANAGE),
      },
      {
        slug: 'whatsapp',
        label: 'WhatsApp',
        icon: MessageCircle,
        keywords: ['whatsapp', 'message'],
        allowed: holds(PERMISSIONS.WHATSAPP_MANAGE),
        needsWhatsApp: true,
      },
    ],
  },
  { id: 'you', label: 'You', tint: 'navy', sections: [ACCOUNT] },
];

/** The groups and sections this person is offered, in menu order; empty groups are dropped. */
export function visibleSettingsGroups(access: SettingsAccess): SettingsGroup[] {
  return SETTINGS_GROUPS.map((group) => ({
    ...group,
    sections: group.sections.filter(
      (section) => section.allowed(access.can) && (!section.needsWhatsApp || access.whatsappOn),
    ),
  })).filter((group) => group.sections.length > 0);
}

/** Where a wide screen opens Settings: the first section this person is offered. */
export function firstVisibleSection(access: SettingsAccess): SettingsSection {
  return visibleSettingsGroups(access).flatMap((group) => group.sections)[0] ?? ACCOUNT;
}

export function findSettingsSection(slug: string): { section: SettingsSection; group: SettingsGroup } | undefined {
  for (const group of SETTINGS_GROUPS) {
    const section = group.sections.find((candidate) => candidate.slug === slug);
    if (section) return { section, group };
  }
  return undefined;
}
