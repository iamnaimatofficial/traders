import { Link } from 'react-router-dom';
import { Banknote, FileText, MapPin, ReceiptText, ShoppingCart, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { PERMISSIONS } from '@/features/auth/permissions';
import type { Permission } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { clockIn, dateIn } from '@/features/staff-map/staff-words';
import { formatDateKey, formatMoney } from '@/lib/format';
import type { WorkEntry, WorkKind } from './profile.api';

/** What each kind is called, its picture, and the screen it opens for someone who may open it. */
const KINDS: Record<WorkKind, { label: string; icon: LucideIcon; to?: (id: string) => string; needs: Permission[] }> = {
  sale: { label: 'Sale', icon: ReceiptText, to: (id) => `/sales-invoices/${id}`, needs: [PERMISSIONS.INVOICES_VIEW] },
  payment: { label: 'Payment', icon: Banknote, to: () => '/payments', needs: [PERMISSIONS.PAYMENTS_VIEW] },
  order: { label: 'Order', icon: ShoppingCart, to: (id) => `/bookings/${id}`, needs: [PERMISSIONS.BOOKINGS_REVIEW] },
  visit: { label: 'Visit', icon: MapPin, needs: [] },
  expense: { label: 'Expense', icon: Wallet, to: () => '/expenses', needs: [PERMISSIONS.EXPENSES_VIEW, PERMISSIONS.EXPENSES_MANAGE] },
};

export function RecentWork({ entries, currency, timeZone }: { entries: WorkEntry[]; currency: string; timeZone: string | undefined }) {
  const { can } = useSession();

  return (
    <Card>
      <CardHeader icon={FileText} title="Recent work" description="The latest first." />
      {entries.length === 0 ? (
        <p className="px-5 py-8 text-center text-body text-ink-muted">Nothing is recorded for these days.</p>
      ) : (
        <ul className="divide-y divide-line-subtle">
          {entries.map(({ id, kind, at, title, detail, amount }) => {
            const { label, icon: Icon, to, needs } = KINDS[kind];
            const href = to && needs.some((permission) => can(permission)) ? to(id) : null;
            return (
              <li key={`${kind}-${id}`} className="flex items-start gap-3 px-5 py-3">
                <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-surface-sunken text-ink-muted">
                  <Icon aria-hidden className="h-4 w-4" />
                </span>
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-body font-semibold text-ink">
                    {href ? (
                      <Link to={href} className="text-info hover:underline">
                        {title}
                      </Link>
                    ) : (
                      title
                    )}
                  </span>
                  <span className="truncate text-body-sm text-ink-muted">{[label, detail].filter(Boolean).join(' · ')}</span>
                  <span className="text-caption text-ink-muted">
                    {formatDateKey(dateIn(timeZone, at))}, {clockIn(timeZone, at)}
                  </span>
                </span>
                {amount !== null && <span className="tabular shrink-0 text-body-sm font-semibold text-ink">{formatMoney(amount, currency)}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
