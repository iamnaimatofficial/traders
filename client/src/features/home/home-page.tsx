import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Boxes, CircleDollarSign, Package, ReceiptText, Settings, Users } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Card, CardBody } from '@/components/ui/card';
import { useSession } from '@/features/auth/session';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';

/**
 * Landing screen.
 *
 * The dashboard proper — KPIs and charts — is Phase 6 and requires real
 * invoice, ledger and stock data to exist. Until then this screen shows the
 * signed-in context and what is coming, deliberately without any placeholder
 * figures: a fabricated total is worse than no total.
 */
const UPCOMING: { icon: LucideIcon; label: string; detail: string }[] = [
  { icon: Users, label: 'Customers & suppliers', detail: 'Records, types and opening balances' },
  { icon: Package, label: 'Products & categories', detail: 'Catalogue, pricing and stock thresholds' },
  { icon: Boxes, label: 'Stock management', detail: 'Movements tracked as auditable transactions' },
  { icon: ReceiptText, label: 'Sales invoices', detail: 'Server-calculated totals and stock deduction' },
  { icon: CircleDollarSign, label: 'Payments & credits', detail: 'Customer and supplier ledgers' },
];

export function HomePage() {
  const { user, isAdmin } = useSession();

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });

  const firstName = user?.name.split(' ')[0] ?? 'there';

  return (
    <>
      <PageHeading
        title={`Welcome, ${firstName}`}
        description={
          business.data
            ? `Signed in to ${business.data.name} as ${user?.role === 'ADMIN' ? 'an administrator' : 'staff'}.`
            : 'Signed in to Naimat Traders.'
        }
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <Card>
          <CardBody>
            <h2 className="font-semibold tracking-tight">Coming in the next releases</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Authentication, users and business settings are live. The operational modules are delivered one at a time,
              each fully working before the next begins.
            </p>

            <ul className="mt-5 space-y-3">
              {UPCOMING.map(({ icon: Icon, label, detail }) => (
                <li key={label} className="flex items-start gap-3">
                  <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
                    <Icon aria-hidden className="h-4 w-4" />
                  </span>
                  <span>
                    <span className="block text-sm font-medium">{label}</span>
                    <span className="block text-xs text-muted-foreground">{detail}</span>
                  </span>
                </li>
              ))}
            </ul>
          </CardBody>
        </Card>

        <Card>
          <CardBody>
            <h2 className="font-semibold tracking-tight">Your account</h2>
            <dl className="mt-4 space-y-3 text-sm">
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Name</dt>
                <dd className="text-right font-medium">{user?.name}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Email</dt>
                <dd className="truncate text-right font-medium">{user?.email}</dd>
              </div>
              <div className="flex justify-between gap-4">
                <dt className="text-muted-foreground">Role</dt>
                <dd className="text-right font-medium">{user?.role === 'ADMIN' ? 'Administrator' : 'Staff'}</dd>
              </div>
              {business.data && (
                <div className="flex justify-between gap-4">
                  <dt className="text-muted-foreground">Currency</dt>
                  <dd className="text-right font-medium">{business.data.currency}</dd>
                </div>
              )}
            </dl>

            {isAdmin && (
              <Link
                to="/settings"
                className="mt-5 inline-flex h-9 items-center gap-2 rounded-md border border-input bg-secondary px-3 text-xs font-semibold text-secondary-foreground transition hover:bg-muted"
              >
                <Settings aria-hidden className="h-4 w-4" />
                Open settings
              </Link>
            )}
          </CardBody>
        </Card>
      </div>
    </>
  );
}
