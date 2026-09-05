import { Link, Route, Routes } from 'react-router-dom';
import { AppShell } from '@/components/app-shell';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/ui/states';
import { RedirectIfAuthenticated, RequireAuth, RequireRole } from '@/features/auth/route-guards';
import { LoginPage } from '@/features/auth/login-page';
import { SetupPage } from '@/features/auth/setup-page';
import { DashboardPage } from '@/features/dashboard/dashboard-page';
import { SettingsPage } from '@/features/business/settings-page';
import { CustomersPage } from '@/features/customers/customers-page';
import { ProductsPage } from '@/features/products/products-page';
import { SuppliersPage } from '@/features/suppliers/suppliers-page';
import { StockPage } from '@/features/stock/stock-page';
import { InvoicesPage } from '@/features/invoices/invoices-page';
import { InvoiceFormPage } from '@/features/invoices/invoice-form-page';
import { InvoiceDetailPage } from '@/features/invoices/invoice-detail-page';
import { PaymentsPage } from '@/features/payments/payments-page';
import { LedgerPage } from '@/features/payments/ledger-page';
import { ReportsPage } from '@/features/reports/reports-page';
import { ExpensesPage } from '@/features/expenses/expenses-page';
import { RecoveryPage } from '@/features/recovery/recovery-page';

/**
 * Route configuration.
 *
 * Public routes are wrapped in `RedirectIfAuthenticated`; everything else sits
 * behind `RequireAuth`, with `RequireRole` for administrator-only areas. These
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
          <Route index element={<DashboardPage />} />

          {/* Master data. Managing customers and products is an explicit Staff
              capability; suppliers are readable by Staff and writable by
              administrators, which the API enforces. */}
          <Route path="/customers" element={<CustomersPage />} />
          <Route path="/products" element={<ProductsPage />} />
          <Route path="/suppliers" element={<SuppliersPage />} />
          {/* Viewing stock is a Staff capability; recording a movement by hand
              is administrator-only, which the API enforces. */}
          <Route path="/stock" element={<StockPage />} />

          {/* Creating invoices is an explicit Staff capability; cancelling one
              reverses money and stock and is administrator-only on the API. */}
          <Route path="/sales-invoices" element={<InvoicesPage />} />
          <Route path="/sales-invoices/new" element={<InvoiceFormPage />} />
          <Route path="/sales-invoices/:id" element={<InvoiceDetailPage />} />

          {/* Receiving a customer payment is a Staff capability; paying a
              supplier and adjusting a balance are administrator-only. */}
          <Route path="/payments" element={<PaymentsPage />} />
          {/* A ledger is a document, not a modal: addressable, full width, and
              openable in its own tab. Reading one is open to any signed-in user;
              the actions on it are gated by role on the server. */}
          <Route path="/ledger/:partyType/:partyId" element={<LedgerPage />} />

          {/* Every report is a shaped view of a screen Staff can already open,
              so reporting follows the same access rule the API applies. */}
          <Route path="/reports" element={<ReportsPage />} />

          {/* Expense figures appear on the profit summary Staff can already
              read, so the screen is open to any signed-in user; recording,
              editing and deleting one is administrator-only on the API. */}
          <Route path="/expenses" element={<ExpensesPage />} />

          {/* Walking a round and collecting is field work, so the challan is
              open to Staff. The areas behind it are configuration, gated to
              administrators on the API. */}
          <Route path="/recovery" element={<RecoveryPage />} />

          <Route element={<RequireRole roles={['ADMIN']} />}>
            <Route path="/settings" element={<SettingsPage />} />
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
