import { useId } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { To } from 'react-router-dom';
import type { UseQueryResult } from '@tanstack/react-query';
import { ChevronRight, CircleDollarSign, FileText, Receipt, TrendingUp } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Badge, Card, CardBody } from '@/components/ui/card';
import { IconChip } from '@/components/ui/icon-chip';
import type { IconTint } from '@/components/ui/icon-chip';
import { EmptyState, ErrorState, LoadingState } from '@/components/ui/states';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { MoneyText } from '@/components/ui/money-text';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import type { FigureTint } from '@/components/ui/stat-tile';
import { cn } from '@/lib/cn';
import { countOf, formatDate, formatDayRange, formatMoney, formatPercent, formatQuantity } from '@/lib/format';
import { paymentTag } from '@/features/invoices/payment-tag';
import type { DashboardCharts, DashboardSummary } from './dashboard.api';
import { reportPath } from './dashboard-links';

/**
 * The pieces the dashboard's tabs share: the month's statement strip, panel
 * rows and lists, and the card every chart sits in with its loading, failure and
 * empty states.
 */

/** A loss is the one state a profit figure can be in other than a profit. */
function profitTone(amount: string): 'danger' | 'success' {
  return Number(amount) < 0 ? 'danger' : 'success';
}

/** The month so far, laid out as a profit and loss statement reads. */
export function MonthStrip({ data, monthStart }: { data: DashboardSummary; monthStart: string }) {
  const { currency, today, sales, profit, comparison } = data;
  const month = profit.month;
  // The statement is offered only to someone who was sent its figures.
  const pnl = month.netProfit === undefined ? undefined : reportPath('profit-summary', monthStart, today);

  return (
    <StatGrid
      title="This month"
      meta={formatDayRange(monthStart, today)}
      action={
        pnl && (
          <Link
            to={pnl}
            className="inline-flex items-center gap-0.5 rounded-sm text-body-sm font-semibold text-accent hover:underline"
          >
            Profit and loss report
            <ChevronRight aria-hidden className="h-4 w-4" />
          </Link>
        )
      }
    >
      <StatTile
        icon={FileText}
        label="Sales"
        value={<MoneyText value={sales.monthTotal} currency={currency} />}
        change={{
          percent: comparison.month.salesChange,
          caption: `vs ${formatDayRange(comparison.month.from, comparison.month.to)}`,
        }}
        detail={`${countOf(sales.monthCount, 'invoice')}${Number(month.returns ?? 0) > 0 ? `, ${formatMoney(month.returns, currency)} returned` : ''}`}
        to={reportPath('sales-daily', monthStart, today)}
      />
      {month.grossProfit !== undefined && month.costOfGoodsSold !== undefined && (
        <StatTile
          icon={TrendingUp}
          tint="emerald"
          label="Gross profit"
          value={<MoneyText value={month.grossProfit} currency={currency} />}
          tone={Number(month.grossProfit) < 0 ? 'danger' : 'default'}
          meter={{
            percent: month.grossMargin ?? null,
            tint: 'emerald',
            caption:
              month.grossMargin == null
                ? `Goods cost ${formatMoney(month.costOfGoodsSold, currency)}`
                : `${formatPercent(month.grossMargin)} margin, goods cost ${formatMoney(month.costOfGoodsSold, currency)}`,
          }}
          to={pnl}
        />
      )}
      <StatTile
        icon={Receipt}
        tint="amber"
        label="Expenses"
        value={<MoneyText value={month.expenses} currency={currency} />}
        meter={{
          percent: month.expenseShare,
          tint: 'amber',
          caption:
            month.expenseShare === null
              ? `${month.expenseCount} recorded`
              : `${formatPercent(month.expenseShare)} of sales, ${month.expenseCount} recorded`,
        }}
        to="/expenses"
      />
      {month.netProfit !== undefined && (
        <StatTile
          icon={CircleDollarSign}
          tint={Number(month.netProfit) < 0 ? 'rose' : 'emerald'}
          label="Net profit"
          value={<MoneyText value={month.netProfit} currency={currency} />}
          tone={profitTone(month.netProfit)}
          meter={{
            percent: month.netMargin ?? null,
            tint: 'emerald',
            caption:
              month.netMargin == null ? 'Gross profit less expenses' : `${formatPercent(month.netMargin)} margin after all costs`,
          }}
          to={pnl}
        />
      )}
    </StatGrid>
  );
}

const ROW_TINTS: Record<FigureTint, string> = {
  indigo: 'bg-info-surface text-info',
  emerald: 'bg-success-surface text-success',
  amber: 'bg-warning-surface text-warning',
  rose: 'bg-danger-surface text-danger',
};

/**
 * One line of a panel list: an icon or avatar, a label over a note, and a value
 * at the right. When it leads somewhere, its label is a link stretched over the
 * whole row. `data-slot="row"` names the row for the tests that read one.
 */
export function PanelRow({
  icon: Icon,
  tint = 'indigo',
  avatar,
  label,
  note,
  value,
  to,
}: {
  icon?: LucideIcon;
  tint?: FigureTint;
  avatar?: ReactNode;
  label: string;
  note: ReactNode;
  value: ReactNode;
  to?: string;
}) {
  const lead =
    avatar ??
    (Icon && (
      <span aria-hidden className={cn('grid h-9 w-9 place-items-center rounded-control', ROW_TINTS[tint])}>
        <Icon className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.9} />
      </span>
    ));

  return (
    <div
      data-slot="row"
      className={cn(
        'relative grid items-center gap-x-3 border-t border-line-subtle px-5 py-3 transition-colors first:border-t-0 hover:bg-surface-sunken',
        lead ? 'grid-cols-[auto_minmax(0,1fr)_auto]' : 'grid-cols-[minmax(0,1fr)_auto]',
      )}
    >
      {lead}
      <span className="min-w-0">
        <span className="block truncate text-body-sm font-semibold text-ink">
          {to ? (
            <Link to={to} className="focus-inset rounded-sm after:absolute after:inset-0">
              {label}
            </Link>
          ) : (
            label
          )}
        </span>
        <span className="block truncate text-caption text-ink-muted">{note}</span>
      </span>
      <span className="flex items-center gap-2 text-right">{value}</span>
    </div>
  );
}

/** A list amount: the rupees leading, at list size. */
export function Amount({ value, currency }: { value: string; currency: string }) {
  return (
    <span className="text-[0.9375rem] font-bold tracking-tight text-ink tabular">
      <MoneyText value={value} currency={currency} />
    </span>
  );
}

type RecentInvoice = DashboardSummary['recentInvoices'][number];

export function RecentInvoicesPanel({ invoices, currency }: { invoices: RecentInvoice[]; currency: string }) {
  const headingId = useId();

  return (
    <Card role="region" aria-labelledby={headingId} className="overflow-hidden">
      <PanelHeader
        headingId={headingId}
        title="Recent invoices"
        description="The latest sales, newest first."
        icon={FileText}
        actions={<PanelLink to="/sales-invoices">View all</PanelLink>}
      />
      {invoices.length === 0 ? (
        <div className="px-5 py-4">
          <EmptyState compact title="No invoices yet" description="Your most recent sales will appear here." />
        </div>
      ) : (
        invoices.map((invoice) => {
          const tag = paymentTag(invoice);
          return (
            <PanelRow
              key={invoice.id}
              avatar={<InitialsAvatar name={invoice.customerName} />}
              label={invoice.customerName}
              note={`${invoice.invoiceNumber}, ${formatDate(invoice.date)}`}
              value={
                <>
                  <Badge tone={tag.tone}>{tag.label}</Badge>
                  <span className="min-w-[7.5rem]">
                    <Amount value={invoice.total} currency={currency} />
                  </span>
                </>
              }
              to={`/sales-invoices/${invoice.id}`}
            />
          );
        })
      )}
    </Card>
  );
}

type TopProduct = DashboardCharts['topProducts'][number];

/** The best sellers as a ranked list, each bar drawn against the first. */
export function TopProductsList({ products, currency }: { products: TopProduct[]; currency: string }) {
  const leader = Number(products[0]?.revenue ?? 0) || 1;

  return (
    <ol>
      {products.map((product) => (
        <li key={product.productId} className="border-t border-line-subtle px-5 py-3 first:border-t-0">
          <span className="flex items-baseline justify-between gap-3 text-body-sm">
            <span className="min-w-0 truncate font-semibold text-ink">{product.name}</span>
            <span className="shrink-0 font-bold text-ink tabular">{formatMoney(product.revenue, currency)}</span>
          </span>
          <span className="block text-caption text-ink-muted">{formatQuantity(product.quantity)} sold</span>
          <span aria-hidden className="mt-2 block h-2 overflow-hidden rounded-full bg-line-subtle">
            <span
              className="block h-full rounded-full bg-gradient-to-r from-chart-bar-strong/70 to-chart-bar-strong"
              style={{ width: `${Math.max(2, (Number(product.revenue) / leader) * 100)}%` }}
            />
          </span>
        </li>
      ))}
    </ol>
  );
}

/**
 * One panel of figures on the dashboard: its card, and the loading, failure and
 * empty states every panel shares. Panels on a tab read one query, so they load
 * and fail together; each decides for itself what "nothing to show" means.
 * `flush` drops the body padding for content that draws its own rows.
 */
export function ChartCard<T>({
  title,
  description,
  icon,
  tint,
  actions,
  query,
  loadingLabel,
  isEmpty,
  empty,
  flush = false,
  className,
  children,
}: {
  title: string;
  description: string;
  icon?: LucideIcon;
  tint?: IconTint;
  actions?: ReactNode;
  query: UseQueryResult<T>;
  loadingLabel: string;
  /** Leave out, with `empty`, for a panel that always has something to show. */
  isEmpty?: (data: T) => boolean;
  empty?: { title: string; description: string };
  flush?: boolean;
  className?: string;
  children: (data: T) => ReactNode;
}) {
  let body: ReactNode;
  let padded = true;
  if (query.isPending) body = <LoadingState label={loadingLabel} />;
  else if (query.isError) body = <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;
  else if (empty && isEmpty?.(query.data)) body = <EmptyState compact title={empty.title} description={empty.description} />;
  else {
    body = children(query.data);
    padded = !flush;
  }

  // While a new period loads, the last one stays on screen (no flash of empty
  // cards) but dimmed, so it never passes for the figures just asked for.
  const stale = query.isPlaceholderData;

  return (
    <Card className={cn('overflow-hidden', className)} aria-busy={query.isFetching}>
      <PanelHeader title={title} description={description} icon={icon} tint={tint} actions={actions} />
      <CardBody className={cn(!padded && 'p-0', 'transition-opacity duration-200', stale && 'opacity-60')}>{body}</CardBody>
    </Card>
  );
}

/**
 * A dashboard panel's header: the icon, the title and the panel's link on one
 * line, and the description beneath them across the card's full width, lined
 * up with the title. Panels sit three to a row on Overview, where a description
 * squeezed in beside the link would wrap to a column of single words.
 */
export function PanelHeader({
  title,
  description,
  icon,
  tint = 'indigo',
  actions,
  headingId,
}: {
  title: string;
  description?: string;
  icon?: LucideIcon;
  tint?: IconTint;
  actions?: ReactNode;
  /** For a card that is a labelled region. */
  headingId?: string;
}) {
  return (
    <div className="border-b border-line-subtle px-5 py-4">
      <div className="flex items-center gap-3">
        {icon && <IconChip icon={icon} tint={tint} />}
        <h2 id={headingId} className="min-w-0 flex-1 text-[0.9375rem] font-bold tracking-tight">
          {title}
        </h2>
        {actions && <div className="flex shrink-0 items-center gap-2.5">{actions}</div>}
      </div>
      {description && <p className={cn('mt-1 text-sm text-ink-muted', icon && 'pl-[2.875rem]')}>{description}</p>}
    </div>
  );
}

/** A stock status in its colour, short enough for a narrow row: "Out" or "Low", heard in full. */
export function StockStatusBadge({ status }: { status: 'LOW_STOCK' | 'OUT_OF_STOCK' }) {
  return status === 'OUT_OF_STOCK' ? (
    <Badge tone="danger">
      Out<span className="sr-only"> of stock</span>
    </Badge>
  ) : (
    <Badge tone="warning">
      Low<span className="sr-only"> stock</span>
    </Badge>
  );
}

/** One figure in a panel's row of figures: a quiet label over a bold value, as a term and its definition. */
export function PanelFigure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-[1.0625rem] font-extrabold tracking-[-0.02em] text-ink tabular">{children}</dd>
    </div>
  );
}

/** One entry in a chart's key: a swatch of the series colour, or a short line for a line series. */
export function LegendKey({ colour, line = false, children }: { colour: string; line?: boolean; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <span
        aria-hidden
        className={cn('shrink-0', line ? 'h-[3px] w-3.5 rounded-full' : 'h-2.5 w-2.5 rounded-[3px]')}
        style={{ background: colour }}
      />
      {children}
    </span>
  );
}

/**
 * A quiet "go there" link in a panel's header. `replace` is for links to another
 * dashboard tab, which swap the address in place the way the tab bar does.
 */
export function PanelLink({ to, replace = false, children }: { to: To; replace?: boolean; children: ReactNode }) {
  return (
    <Link
      to={to}
      replace={replace}
      className="inline-flex shrink-0 items-center gap-0.5 rounded-sm text-body-sm font-semibold text-accent hover:underline"
    >
      {children}
      <ChevronRight aria-hidden className="h-4 w-4" />
    </Link>
  );
}
