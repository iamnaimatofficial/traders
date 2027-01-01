import { Link, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/app-shell';
import { canOpen, visibleItems } from '@/components/nav-model';
import { Button } from '@/components/ui/button';
import { EmptyState, ForbiddenState } from '@/components/ui/states';
import { useSession } from '@/features/auth/session';
import { RedirectIfAuthenticated, RequireAuth, RequirePermission } from '@/features/auth/route-guards';
import { PERMISSIONS } from '@/features/auth/permissions';
import { LoginPage } from '@/features/auth/login-page';
import { SetupPage } from '@/features/auth/setup-page';
import { ProfilePage } from '@/features/profile/profile-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { SettingsIndex } from '@/features/settings/settings-index';
import { SettingsLayout } from '@/features/settings/settings-layout';
import { SettingsSectionPage } from '@/features/settings/settings-section-page';
import { CustomersPage } from '@/features/customers/customers-page';
import { BookOrderPage } from '@/features/bookings/book-order-page';
import { BookedOrdersPage } from '@/features/bookings/booked-orders-page';
import { BookingReviewPage } from '@/features/bookings/booking-review-page';
import { StaffMapPage } from '@/features/staff-map/staff-map-page';
import { ProductsPage } from '@/features/products/products-page';
import { ProductDetailPage } from '@/features/products/product-detail-page';
import { ProductFormPage } from '@/features/products/product-form-page';
import { SuppliersPage } from '@/features/suppliers/suppliers-page';
import { PayrollPage } from '@/features/payroll/payroll-page';
import { PayslipDetailPage } from '@/features/payroll/payslip-detail-page';
import { StockPage } from '@/features/stock/stock-page';
import { BulkStockEntryPage } from '@/features/stock/bulk-stock-entry-page';
import { InvoicesPage } from '@/features/invoices/invoices-page';
import { InvoiceFormPage } from '@/features/invoices/invoice-form-page';
import { ReturnFormPage } from '@/features/returns/return-form-page';
import { ReturnsPage } from '@/features/returns/returns-page';
import { InvoiceDetailPage } from '@/features/invoices/invoice-detail-page';
import { PaymentsPage } from '@/features/payments/payments-page';
import { DepositPage } from '@/features/payments/deposit-page';
import { LedgerPage } from '@/features/payments/ledger-page';
import { BankAccountsPage } from '@/features/bank-accounts/bank-accounts-page';
import { ReportsPage } from '@/features/reports/reports-page';
import { ExpensesPage } from '@/features/expenses/expenses-page';
import { RecoveryPage } from '@/features/recovery/recovery-page';

/**
 * "/" is where signing in lands. Whoever may not see the dashboard is taken to
 * the first screen they can open, instead of being refused at the door.
 */
function HomeScreen() {
  const { user, can } = useSession();
  if (can(PERMISSIONS.DASHBOARD_VIEW)) return <DashboardPage />;

  const [first] = visibleItems((item) => item.available && canOpen(item, user?.permissions ?? []));
  return first ? <Navigate to={first.to} replace /> : <ForbiddenState />;
}

/**
 * Route configuration.
 *
 * Public routes are wrapped in `RedirectIfAuthenticated`; everything else sits
 * behind `RequireAuth`, with `RequirePermission` for restricted areas. These
 * guards control what is rendered — the API independently enforces access on
 * every request.
 */
export function AppRoutes() {
  return (
    <Routes>
      <Route element={<RedirectIfAuthenticated />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/setup" element={<SetupPage />} />
      </Route>

      <Route element={<RequireAuth />}>
        <Route element={<AppShell />}>
          {/* Each screen sits behind the permission its own API calls need, so
              a user who reaches one by typing its URL is told plainly rather
              than shown a page that then fails every request it makes. */}
          <Route index element={<HomeScreen />} />

          {/* Everybody has their own; the server decides who may open another's. */}
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/profile/:id" element={<ProfilePage />} />

          {/* Order bookers read their own customers; the page hides adding and editing. */}
          <Route element={<RequirePermission anyOf={[PERMISSIONS.CUSTOMERS_MANAGE, PERMISSIONS.ORDERS_BOOK]} />}>
            <Route path="/customers" element={<CustomersPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={[PERMISSIONS.ORDERS_BOOK]} />}>
            <Route path="/order-booking" element={<BookOrderPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={[PERMISSIONS.BOOKINGS_REVIEW]} />}>
            <Route path="/bookings" element={<BookedOrdersPage />} />
            <Route path="/bookings/:id" element={<BookingReviewPage />} />
          </Route>
          {/* Location is private: its own permission, held only by an administrator until granted. */}
          <Route element={<RequirePermission anyOf={[PERMISSIONS.STAFF_LOCATE]} />}>
            <Route path="/staff-map" element={<StaffMapPage />} />
          </Route>
          <Route
            element={
              <RequirePermission
                anyOf={[PERMISSIONS.PRODUCTS_MANAGE, PERMISSIONS.INVOICES_CREATE, PERMISSIONS.STOCK_VIEW]}
              />
            }
          >
            <Route path="/products" element={<ProductsPage />} />
            {/* Viewing is part of reading the catalogue: a role that can raise a
                sale has to be able to look up what a product costs, and that is
                a different capability from changing one. */}
            <Route path="/products/:id" element={<ProductDetailPage />} />
          </Route>
          {/* Add and edit are the only catalogue routes behind products.manage.
              `/products/new` and `/products/:id` both match "new", and the
              static segment wins — the router ranks by specificity, not by
              declaration order, so these two cannot collide. */}
          <Route element={<RequirePermission anyOf={[PERMISSIONS.PRODUCTS_MANAGE]} />}>
            <Route path="/products/new" element={<ProductFormPage />} />
            <Route path="/products/:id/edit" element={<ProductFormPage />} />
          </Route>
          <Route
            element={<RequirePermission anyOf={[PERMISSIONS.SUPPLIERS_VIEW, PERMISSIONS.SUPPLIERS_MANAGE]} />}
          >
            <Route path="/suppliers" element={<SuppliersPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={[PERMISSIONS.STOCK_VIEW]} />}>
            <Route path="/stock" element={<StockPage />} />
          </Route>
          {/* Receiving stock is its own permission: seeing what is on the shelf is not enough. */}
          <Route element={<RequirePermission anyOf={[PERMISSIONS.STOCK_RECORD]} />}>
            <Route path="/stock/bulk-entry" element={<BulkStockEntryPage />} />
          </Route>

          {/* Pay is private: its own permissions, held by no role until an administrator
              grants them. The pages hide what the holder may only read. */}
          <Route element={<RequirePermission anyOf={[PERMISSIONS.PAYROLL_VIEW, PERMISSIONS.PAYROLL_MANAGE]} />}>
            <Route path="/payroll" element={<PayrollPage />} />
            <Route path="/payroll/payslips/:id" element={<PayslipDetailPage />} />
          </Route>

          <Route element={<RequirePermission anyOf={[PERMISSIONS.INVOICES_VIEW]} />}>
            <Route path="/sales-invoices" element={<InvoicesPage />} />
            <Route path="/sales-invoices/:id" element={<InvoiceDetailPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={[PERMISSIONS.INVOICES_CREATE]} />}>
            <Route path="/sales-invoices/new" element={<InvoiceFormPage />} />
          </Route>

          <Route element={<RequirePermission anyOf={[PERMISSIONS.RETURNS_VIEW]} />}>
            <Route path="/sales-returns" element={<ReturnsPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={[PERMISSIONS.RETURNS_CREATE]} />}>
            <Route path="/sales-returns/new" element={<ReturnFormPage />} />
          </Route>

          <Route element={<RequirePermission anyOf={[PERMISSIONS.PAYMENTS_RECEIVE]} />}>
            <Route path="/payments/deposit" element={<DepositPage />} />
          </Route>
          <Route element={<RequirePermission anyOf={[PERMISSIONS.PAYMENTS_VIEW]} />}>
            <Route path="/payments" element={<PaymentsPage />} />
            <Route path="/bank-accounts" element={<BankAccountsPage />} />
          </Route>
          {/* A ledger is a document, not a modal: addressable, full width, and
              openable in its own tab. The actions on it are gated separately. */}
          <Route element={<RequirePermission anyOf={[PERMISSIONS.CREDITS_VIEW]} />}>
            <Route path="/ledger/:partyType/:partyId" element={<LedgerPage />} />
          </Route>

          <Route element={<RequirePermission anyOf={[PERMISSIONS.REPORTS_VIEW]} />}>
            <Route path="/reports" element={<ReportsPage />} />
          </Route>

          <Route element={<RequirePermission anyOf={[PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE]} />}>
            <Route path="/expenses" element={<ExpensesPage />} />
          </Route>

          <Route element={<RequirePermission anyOf={[PERMISSIONS.RECOVERY_VIEW]} />}>
            <Route path="/recovery" element={<RecoveryPage />} />
          </Route>

          {/* Settings is fifteen sections behind several permissions. The guard
              admits anyone who can use at least one; the menu offers only what
              this person may open, and each section's address checks again. */}
          <Route
            element={
              <RequirePermission
                anyOf={[
                  PERMISSIONS.BUSINESS_MANAGE,
                  PERMISSIONS.USERS_MANAGE,
                  PERMISSIONS.ROLES_MANAGE,
                  PERMISSIONS.REFERENCE_MANAGE,
                ]}
              />
            }
          >
            <Route path="/settings" element={<SettingsLayout />}>
              <Route index element={<SettingsIndex />} />
              <Route path=":slug" element={<SettingsSectionPage />} />
            </Route>
          </Route>

          <Route path="*" element={<NotFoundPage />} />
        </Route>
      </Route>
    </Routes>
  );
}

function NotFoundPage() {
  return (
    <EmptyState
      title="Page not found"
      description="That page does not exist, or the module it belongs to has not been released yet."
      action={
        <Link to="/">
          <Button size="sm" variant="secondary">
            Back to dashboard
          </Button>
        </Link>
      }
    />
  );
}
