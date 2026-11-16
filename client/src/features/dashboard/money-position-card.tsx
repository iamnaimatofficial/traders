import { useId } from 'react';
import { Scale, Truck, Users, Wallet } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { IconChip } from '@/components/ui/icon-chip';
import { MoneyText } from '@/components/ui/money-text';
import { cn } from '@/lib/cn';
import { countOf, formatDate } from '@/lib/format';
import type { ChartWindow, DashboardSummary } from './dashboard.api';
import { dashboardSearch } from './dashboard-links';
import { PanelLink, PanelRow } from './dashboard-parts';

/**
 * Where the money stands right now: the cash in the drawer, what customers owe,
 * what is owed to suppliers, and the two netted. Positions, not a period, so it
 * does not move with the period switch. There is no bank balance: the app sees
 * only what passes through it, and says so on the Money tab.
 */
export function MoneyPositionCard({ summary, days }: { summary: DashboardSummary; days: ChartWindow }) {
  const headingId = useId();
  const { currency, cash, receivables, payables, netOwed } = summary;
  const owesSuppliers = Number(payables.total) > 0;
  const netNegative = Number(netOwed) < 0;

  return (
    <Card role="region" aria-labelledby={headingId} className="overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-line-subtle px-5 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <IconChip icon={Scale} tint="emerald" />
          <div className="min-w-0">
            <h2 id={headingId} className="text-[0.9375rem] font-bold tracking-tight">
              Money position
            </h2>
            <p className="mt-0.5 text-sm text-ink-muted">Cash in hand, and what is owed both ways.</p>
          </div>
        </div>
        <PanelLink to={{ search: dashboardSearch('money', days) }} replace>
          Money tab
        </PanelLink>
      </div>

      <PanelRow
        icon={Wallet}
        tint="emerald"
        label="Cash in hand"
        note={cash.openingDate ? `Counted from ${formatDate(cash.openingDate)}` : 'No opening balance set'}
        value={<Figure value={cash.inHand} currency={currency} />}
      />
      <PanelRow
        icon={Users}
        label="Customers owe you"
        note={
          receivables.over90 > 0
            ? `${countOf(receivables.parties, 'customer')}, ${receivables.over90} over 90 days`
            : countOf(receivables.parties, 'customer')
        }
        value={<Figure value={receivables.total} currency={currency} />}
        to="/payments"
      />
      <PanelRow
        icon={Truck}
        tint="amber"
        label="You owe suppliers"
        note={countOf(payables.parties, 'supplier')}
        value={
          <Figure
            value={payables.total}
            currency={currency}
            // Shown as the subtraction it is in the net below; the label already
            // says which way it is owed, so the sign stays visual.
            sign={owesSuppliers ? '−' : undefined}
            className={owesSuppliers ? 'text-danger' : undefined}
          />
        }
        to="/payments"
      />
      <div className="border-t border-line bg-surface-sunken/60">
        <PanelRow
          icon={Scale}
          tint={netNegative ? 'rose' : 'emerald'}
          label="Net owed to you"
          note="What customers owe, less what you owe suppliers"
          value={<Figure value={netOwed} currency={currency} className={netNegative ? 'text-danger' : 'text-success'} />}
        />
      </div>
    </Card>
  );
}

function Figure({
  value,
  currency,
  sign,
  className,
}: {
  value: string;
  currency: string;
  sign?: string;
  className?: string;
}) {
  return (
    <span className={cn('text-[0.9375rem] font-bold tracking-tight text-ink tabular', className)}>
      {sign && <span aria-hidden>{sign}</span>}
      <MoneyText value={value} currency={currency} />
    </span>
  );
}
