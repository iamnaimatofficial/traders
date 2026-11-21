import type { ReactNode } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Hourglass, Landmark, Scale, Truck, Users, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { IconChip } from '@/components/ui/icon-chip';
import type { IconTint } from '@/components/ui/icon-chip';
import { MoneyText } from '@/components/ui/money-text';
import { cn } from '@/lib/cn';
import { countOf, formatDate, formatMoney } from '@/lib/format';
import {
  dashboardChartsQueryKey,
  dashboardInsightQueryKey,
  fetchDashboardCharts,
  fetchMoneyInsight,
} from './dashboard.api';
import type { ChartWindow, MoneyInsight } from './dashboard.api';
import { ChartCard, PanelFigure } from './dashboard-parts';
import { MoneyFlowChart } from './money-flow-chart';
import { ReceivablesAgeingChart } from './receivables-ageing-chart';

/**
 * Where the money is: the position right now as a sum (cash, plus what
 * customers owe, less what is owed to suppliers), what went through each bank
 * account, money in against money out each week, and how old the money still
 * owed is. There is no bank balance anywhere, on purpose.
 */
export function MoneyTab({ days }: { days: ChartWindow }) {
  const money = useQuery({
    queryKey: dashboardInsightQueryKey('money', days),
    queryFn: ({ signal }) => fetchMoneyInsight(days, signal),
    placeholderData: keepPreviousData,
  });
  // Ageing is a snapshot of the ledger and travels with the charts, which
  // Overview has usually fetched already.
  const charts = useQuery({
    queryKey: dashboardChartsQueryKey(days),
    queryFn: ({ signal }) => fetchDashboardCharts(days, signal),
    placeholderData: keepPreviousData,
  });

  return (
    <>
      <ChartCard
        title="Money position"
        description="Cash in hand, and what is owed both ways, right now."
        icon={Scale}
        tint="emerald"
        query={money}
        loadingLabel="Loading the money position…"
        className="mb-6"
        flush
      >
        {(data) => <Position data={data} />}
      </ChartCard>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.65fr)_minmax(0,1fr)] xl:items-start">
        <ChartCard
          title="Money in and out"
          description={`Each week of the last ${days} days: received from customers, against paid to suppliers and expenses.`}
          icon={ArrowLeftRight}
          query={money}
          loadingLabel="Loading money in and out…"
          isEmpty={(data) => data.flow.every((week) => Number(week.moneyIn) === 0 && Number(week.moneyOut) === 0)}
          empty={{
            title: 'No money in or out in this period',
            description: `Nothing was received from customers or paid out in the last ${days} days.`,
          }}
        >
          {(data) => (
            <>
              <dl className="mb-4 flex flex-wrap gap-x-8 gap-y-3">
                <PanelFigure label="Money in">
                  <span className="text-success">
                    <MoneyText value={data.totals.moneyIn} currency={data.currency} />
                  </span>
                </PanelFigure>
                <PanelFigure label="Money out">
                  <MoneyText value={data.totals.moneyOut} currency={data.currency} />
                </PanelFigure>
                <PanelFigure label="Left over">
                  <span className={Number(data.totals.leftOver) < 0 ? 'text-danger' : 'text-success'}>
                    <MoneyText value={data.totals.leftOver} currency={data.currency} />
                  </span>
                </PanelFigure>
              </dl>
              <MoneyFlowChart flow={data.flow} currency={data.currency} days={data.days} />
            </>
          )}
        </ChartCard>

        <ChartCard
          title="Outstanding by age"
          description="What is owed, by how long since that customer last paid anything. A snapshot of now, not of the period."
          icon={Hourglass}
          tint="amber"
          query={charts}
          loadingLabel="Loading balances…"
          isEmpty={(data) => data.receivablesAgeing.every((band) => Number(band.total) === 0)}
          empty={{ title: 'Nothing outstanding', description: 'No active customer is carrying a balance.' }}
        >
          {(data) => <ReceivablesAgeingChart data={data.receivablesAgeing} currency={data.currency} />}
        </ChartCard>
      </div>
    </>
  );
}

/** The position as the sum it is: cash, customers owe, minus suppliers, equals net. */
function Position({ data }: { data: MoneyInsight }) {
  const { position, currency } = data;
  const net = Number(position.netOwed);

  return (
    <>
      <dl className="grid grid-cols-1 gap-px bg-line-subtle sm:grid-cols-2 xl:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,1.15fr)]">
        <PositionCell
          icon={Wallet}
          tint="emerald"
          label="Cash in hand"
          value={<MoneyText value={position.cashInHand} currency={currency} />}
          note={
            position.openingDate
              ? `Counted from ${formatDate(position.openingDate)}`
              : 'No opening balance set, so this is movement only'
          }
        />
        <PositionCell
          icon={Users}
          label="Customers owe you"
          value={<MoneyText value={position.receivables} currency={currency} />}
          note={countOf(position.receivableParties, 'customer')}
        />
        <PositionCell
          icon={Truck}
          tint="rose"
          operator="−"
          label="You owe suppliers"
          value={<MoneyText value={position.payables} currency={currency} />}
          valueClassName={Number(position.payables) > 0 ? 'text-danger' : undefined}
          note={countOf(position.payableParties, 'supplier')}
        />
        <PositionCell
          icon={Scale}
          tint={net < 0 ? 'rose' : 'emerald'}
          operator="="
          label="Net owed to you"
          value={<MoneyText value={position.netOwed} currency={currency} />}
          valueClassName={net < 0 ? 'text-danger' : 'text-success'}
          note={net < 0 ? 'You owe more than customers owe you' : 'Customers owe you more than you owe'}
          net={net < 0 ? 'owing' : 'owed'}
        />
      </dl>
      <Banks data={data} />
    </>
  );
}

function PositionCell({
  icon,
  tint = 'indigo',
  label,
  value,
  valueClassName,
  note,
  operator,
  net,
}: {
  icon: LucideIcon;
  tint?: IconTint;
  label: string;
  value: ReactNode;
  valueClassName?: string;
  note: string;
  /** The sign that joins this figure to the one before it, drawn on the seam between them. */
  operator?: '−' | '=';
  /** Marks the result of the sum, washed in the colour of which way the money is owed. */
  net?: 'owed' | 'owing';
}) {
  return (
    <div
      className={cn(
        'relative min-w-0 bg-surface px-5 pb-5 pt-[1.125rem]',
        net && 'bg-gradient-to-br to-surface',
        net === 'owed' && 'from-success-surface',
        net === 'owing' && 'from-danger-surface',
      )}
    >
      {operator && (
        <span
          aria-hidden
          className="absolute -left-[11px] top-1/2 z-[1] hidden h-[22px] w-[22px] -translate-y-1/2 place-items-center rounded-full border border-line bg-surface text-[0.8125rem] font-extrabold text-ink-muted xl:grid"
        >
          {operator}
        </span>
      )}
      <dt className="flex items-center gap-2.5 text-body-sm font-medium text-ink-muted">
        <IconChip icon={icon} tint={tint} />
        {label}
      </dt>
      <dd
        className={cn(
          'mt-3 font-extrabold leading-tight tracking-[-0.03em] text-ink tabular',
          net ? 'text-[1.625rem]' : 'text-[1.4375rem]',
          valueClassName,
        )}
      >
        {value}
      </dd>
      <dd className="mt-2 text-caption text-ink-muted">{note}</dd>
    </div>
  );
}

/** Money in and out of each bank account in the period, and never a balance. */
function Banks({ data }: { data: MoneyInsight }) {
  const { banks, currency, days } = data;

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line-subtle px-5 py-3.5">
      <h3 className="text-caption font-semibold text-ink-muted">Through the banks, last {days} days</h3>
      {banks.length === 0 ? (
        <p className="text-caption text-ink-muted">No money went in or out of a bank account.</p>
      ) : (
        <ul aria-label="Bank accounts" className="flex flex-wrap gap-2">
          {banks.map((bank) => (
            <li
              key={bank.accountId ?? 'none'}
              className="inline-flex items-center gap-2 rounded-control border border-line bg-surface-sunken px-2.5 py-1.5 text-caption"
            >
              <Landmark aria-hidden className="h-3.5 w-3.5 text-ink-muted" />
              <span className="font-semibold text-ink">{bank.name}</span>
              <span className="text-ink">
                in <span className="font-bold tabular">{formatMoney(bank.moneyIn, currency)}</span>
              </span>
              <span className="text-ink-muted">
                out <span className="tabular">{formatMoney(bank.moneyOut, currency)}</span>
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-caption text-ink-muted sm:ml-auto">
        The app sees only what passes through it, so it shows no bank balance.
      </p>
    </div>
  );
}
