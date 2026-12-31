import { useId } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDownToLine, Banknote, FileText, TrendingUp } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { ChangeChip, MoneyText } from '@/components/ui/money-text';
import { cn } from '@/lib/cn';
import { lastCountText } from '@/features/cash-count/cash-count';
import { countOf, formatMoney, formatPercent, weekdayOfKey } from '@/lib/format';
import type { DashboardSummary } from './dashboard.api';
import { Sparkline } from './sparkline';

/**
 * Hairlines between the four figures: two by two below `xl`, one row from it.
 * Each cell draws only the edges it shares with an earlier neighbour.
 */
const CELL_EDGES = ['', 'border-l', 'border-t xl:border-l xl:border-t-0', 'border-l border-t xl:border-t-0'] as const;

/**
 * Today, in the navy panel: the one bold surface on the dashboard.
 *
 * Read in the order the day is lived: what was sold, what came in, what is in
 * the drawer, and what the sales left after the cost of the goods. Sales,
 * received and gross profit are compared with the same weekday last week,
 * because a shop's trade runs on a weekly rhythm — a Saturday is measured
 * against a Saturday, not against a quiet Friday.
 *
 * "Received" is not part of today's sales: it counts every receipt taken today,
 * whatever it was against, so a collector bringing in last month's credit lands
 * here. "Cash in hand" counts only methods flagged as cash, so it will not tally
 * with "Received" when part of the takings went to the bank. Both are right.
 */
export function TodayPanel({ data, links }: { data: DashboardSummary; links: { sales: string; profit: string } }) {
  const headingId = useId();
  const { currency, sales, todayMoney, cash, profit, comparison, profitTrend = [] } = data;
  const trend = profitTrend.map((day) => Number(day.grossProfit));
  // Absent, not zero: the server leaves profit out for someone who may not see it.
  const { grossProfit, grossMargin, netProfit } = profit.today;
  const showsProfit = grossProfit !== undefined && netProfit !== undefined;

  return (
    <section aria-labelledby={headingId} className="today-panel relative mb-6 overflow-hidden rounded-hero text-white">
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 pb-2 pt-5 sm:px-6">
        <h2 id={headingId} className="flex items-center gap-2.5 text-[0.9375rem] font-bold">
          <span
            aria-hidden
            className="h-2 w-2 rounded-full bg-sidebar-marker shadow-[0_0_0_4px_hsl(var(--sidebar-marker)/0.18)]"
          />
          Today
        </h2>
        <p className="text-caption text-sidebar-ink-subtle">Compared with last {weekdayOfKey(comparison.today.date)}</p>
      </div>

      <div className={cn('grid grid-cols-2', showsProfit ? 'xl:grid-cols-[1fr_1fr_1fr_1.3fr]' : 'xl:grid-cols-3')}>
        <HeroFigure
          position={0}
          icon={FileText}
          label="Sales"
          to={links.sales}
          value={<MoneyText value={sales.todayTotal} currency={currency} />}
          change={comparison.today.salesChange}
          caption={countOf(sales.todayCount, 'invoice')}
          detail={
            Number(todayMoney.creditGiven) > 0
              ? `${formatMoney(todayMoney.creditGiven, currency)} went on credit`
              : 'Nothing went on credit'
          }
        />
        <HeroFigure
          position={1}
          icon={ArrowDownToLine}
          label="Received"
          to="/payments"
          value={<MoneyText value={todayMoney.received} currency={currency} />}
          change={comparison.today.receivedChange}
          caption={countOf(todayMoney.receiptCount, 'receipt')}
          detail="Including recoveries"
        />
        <HeroFigure
          position={2}
          // Three figures leave the third on a line of its own on a phone: it takes the whole line.
          wide={!showsProfit}
          icon={Banknote}
          label="Cash in hand"
          value={<MoneyText value={cash.inHand} currency={currency} />}
          caption={`${formatMoney(cash.todayIn, currency)} in, ${formatMoney(cash.todayOut, currency)} out today`}
          // Without an opening figure the total cannot match a physical count,
          // and saying so beats implying a balance the system cannot know.
          detail={
            cash.lastCount ? (
              <span className="font-semibold text-sidebar-marker">{lastCountText(cash.lastCount)}</span>
            ) : !cash.openingDate ? (
              'No opening balance set, so this is movement only'
            ) : cash.lastCount === null ? (
              'Not counted today'
            ) : undefined
          }
          detailTone={cash.openingDate || cash.lastCount ? undefined : 'warning'}
        />
        {showsProfit && (
          <HeroFigure
            position={3}
            icon={TrendingUp}
            tint="emerald"
            label="Gross profit"
            to={links.profit}
            value={<MoneyText value={grossProfit} currency={currency} />}
            valueTone={Number(grossProfit) < 0 ? 'loss' : 'profit'}
            change={comparison.today.grossProfitChange}
            caption={grossMargin == null ? 'No sales yet' : `${formatPercent(grossMargin)} margin`}
            detail={`Net ${formatMoney(netProfit, currency)} after today's expenses`}
            trend={trend}
          />
        )}
      </div>
    </section>
  );
}

/**
 * One figure on the navy panel.
 *
 * The cell is a grid holding the label and the figure as <p>s with no <div>
 * between them and the cell — the lookup the dashboard's tests use. When the
 * figure leads somewhere, a link is stretched over the whole cell.
 */
function HeroFigure({
  position,
  wide,
  icon: Icon,
  tint = 'glass',
  label,
  to,
  value,
  valueTone,
  change,
  caption,
  detail,
  detailTone,
  trend,
}: {
  position: 0 | 1 | 2 | 3;
  /** Takes the whole row on a narrow screen. */
  wide?: boolean;
  icon: LucideIcon;
  tint?: 'glass' | 'emerald';
  label: string;
  to?: string;
  value: ReactNode;
  valueTone?: 'profit' | 'loss';
  /** Undefined: no comparison for this figure. Null: nothing to compare with ("New"). */
  change?: string | null;
  caption: ReactNode;
  detail?: ReactNode;
  detailTone?: 'warning';
  trend?: number[];
}) {
  return (
    <div
      className={cn(
        'kpi-card relative grid min-w-0 grid-cols-[auto_minmax(0,1fr)] content-start gap-x-2.5 border-white/[0.08] px-5 pb-6 pt-4 sm:px-6',
        CELL_EDGES[position],
        wide && 'col-span-2 xl:col-span-1',
      )}
    >
      {to && (
        <Link
          to={to}
          aria-label={label}
          className="focus-inset absolute inset-0 z-10 transition-colors hover:bg-white/[0.03]"
        />
      )}
      <span
        aria-hidden
        className={cn(
          'grid h-[2.125rem] w-[2.125rem] place-items-center rounded-control shadow-[inset_0_1px_0_rgb(255_255_255/0.12)] ring-1 ring-inset',
          tint === 'emerald'
            ? 'bg-sidebar-marker/20 text-sidebar-marker ring-sidebar-marker/25'
            : 'bg-white/10 text-sidebar-ink ring-white/[0.06]',
        )}
      >
        <Icon className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.9} />
      </span>
      <p className="self-center text-body-sm font-medium text-sidebar-ink-muted">{label}</p>
      <p
        className={cn(
          'today-value col-span-2 mt-3 break-words font-extrabold leading-tight tracking-[-0.035em] tabular',
          valueTone === 'profit' && 'text-sidebar-marker',
          valueTone === 'loss' && 'text-sidebar-danger',
        )}
      >
        {value}
      </p>
      <p className="col-span-2 mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-sidebar-ink-subtle">
        {change !== undefined && <ChangeChip percent={change} surface="dark" />}
        {caption}
      </p>
      {detail && (
        <p
          className={cn(
            'col-span-2 mt-1 text-caption',
            detailTone === 'warning' ? 'text-sidebar-warning' : 'text-sidebar-ink-subtle',
          )}
        >
          {detail}
        </p>
      )}
      {/* The week's shape: beside the figure where the cell is wide, under it where it is not. */}
      {trend && (
        <span aria-hidden className="col-span-2 mt-3 block xl:absolute xl:bottom-6 xl:right-6 xl:mt-0">
          <Sparkline values={trend} />
        </span>
      )}
    </div>
  );
}
