import type { ComponentType } from 'react';
import { BankAccountsPanel } from '@/features/bank-accounts/bank-accounts-panel';
import { BusinessDetailsSection } from '@/features/business/business-details-section';
import { DayAndCashSection } from '@/features/business/day-and-cash-section';
import { InvoicingSection } from '@/features/business/invoicing-section';
import { CategoriesPanel } from '@/features/categories/categories-panel';
import { CustomerTypesPanel } from '@/features/customer-types/customer-types-panel';
import { ExpenseCategoriesPanel } from '@/features/expenses/expense-categories-panel';
import { OnlineShopSection } from '@/features/online-shop/online-shop-section';
import { PaymentMethodsPanel } from '@/features/payment-methods/payment-methods-panel';
import { RecoveryAreasPanel } from '@/features/recovery/recovery-areas-panel';
import { RecoverySettingsPanel } from '@/features/recovery/recovery-settings-panel';
import { RolesPanel } from '@/features/roles/roles-panel';
import { ShopBannersSection } from '@/features/shop-design/shop-banners-section';
import { UnitsPanel } from '@/features/units/units-panel';
import { UsersPanel } from '@/features/users/users-panel';
import { WhatsAppPanel } from '@/features/whatsapp/whatsapp-panel';
import { AccountSection } from './account-section';

/**
 * The screen behind each settings address, keyed by section slug.
 *
 * Kept apart from the section model so that Ctrl K, which reads the model, does
 * not pull every settings screen into the main bundle's import graph. A test
 * checks that every section in the model has a screen here.
 */
export const SECTION_SCREENS: Record<string, ComponentType> = {
  business: BusinessDetailsSection,
  invoicing: InvoicingSection,
  'day-and-cash': DayAndCashSection,
  'online-shop': OnlineShopSection,
  'shop-banners': ShopBannersSection,
  categories: CategoriesPanel,
  'customer-types': CustomerTypesPanel,
  units: UnitsPanel,
  'expense-categories': ExpenseCategoriesPanel,
  'payment-methods': PaymentMethodsPanel,
  'bank-accounts': BankAccountsPanel,
  'recovery-areas': RecoveryAreasPanel,
  users: UsersPanel,
  roles: RolesPanel,
  recovery: RecoverySettingsPanel,
  whatsapp: WhatsAppPanel,
  account: AccountSection,
};
