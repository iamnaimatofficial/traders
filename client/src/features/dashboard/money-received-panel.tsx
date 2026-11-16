import { useId } from 'react';
import type { ReactNode } from 'react';
import type { UseQueryResult } from '@tanstack/react-query';
import { ArrowDownToLine } from 'lucide-react';
import { Area, AreaChart, CartesianGrid, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChangeChip, MoneyText } from '@/components/ui/money-text';
import { formatDateKey, formatMoney, formatShare } from '@/lib/format';
import { compactNumber, useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { ChartWindow, DashboardCharts } from './dashboard.api';
import { dashboardSearch } from './dashboard-links';
import { ChartCard, PanelLink } from './dashboard-parts';

/** Payment-method colours in the split bar, biggest first. Tokens, so they hold in both themes. */
const METHOD_COLOURS = ['--chart-profit', '--chart-1', '--chart-3', '--chart-2', '--chart-4', '--chart-5'] as const;

/**
 * Money received: every receipt from customers over the period, day by day.
 *
 * The total, the average day, the receipts and the change against the period
 * before sit above an area chart; the average is drawn as a dashed line and the
 * best day is marked, so a strong or weak day reads against a normal one. Under
 * it, one bar shows how the money arrived.
 */
export function MoneyReceivedPanel({
  query,
  currency,
  days,
}: {
  query: UseQueryResult<DashboardCharts>;
  currency: string;
  days: ChartWindow;
}) {
  return (
    <ChartCard
      title="Money received"
      description={`Last ${days} days: every receipt from customers, recoveries included.`}
      icon={ArrowDownToLine}
      tint="emerald"
      actions={
        <PanelLink to={{ search: dashboardSearch('money', days) }} replace>
          Money tab
        </PanelLink>
      }
      query={query}
      loadingLabel="Loading receipts…"
      isEmpty={(data) => Number(data.receivedTotal) === 0}
      empty={{
        title: 'Nothing received in this period',
        description: `No customer payment was recorded in the last ${days} days.`,
      }}
    >
      {(data) => <MoneyReceivedBody data={data} currency={currency} />}
    </ChartCard>
  );
}

/** Drawn from the response's own `days`, so a period still loading never mixes with the last one. */
function MoneyReceivedBody({ data, currency }: { data: DashboardCharts; currency: string }) {
  const CHART = useChartTheme();
  const gradientId = useId();
  const { days } = data;
  const points = data.cashCollected.map((point) => ({ ...point, value: Number(point.amount) }));
  const average = Number(data.receivedTotal) / days;
  const best = points.reduce<(typeof points)[number] | undefined>(
    (top, point) => (top === undefined || point.value > top.value ? point : top),
    undefined,
  );

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        Money received each day for the last {days} days, {formatMoney(data.receivedTotal, currency)} in all.
      </figcaption>
      <table className="sr-only">
        <caption>Money received each day for the last {days} days</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Received</th>
            <th scope="col">Receipts</th>
          </tr>
        </thead>
        <tbody>
          {points.map((point) => (
            <tr key={point.date}>
              <th scope="row">{formatDateKey(point.date)}</th>
              <td>{formatMoney(point.amount, currency)}</td>
              <td>{point.receipts}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <dl className="mb-4 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
        <Figure label="Received">
          <span className="text-success">
            <MoneyText value={data.receivedTotal} currency={currency} />
          </span>
        </Figure>
        <Figure label="A day on average">{formatMoney(average.toFixed(2), currency)}</Figure>
        <Figure label="Receipts">{data.receiptCount}</Figure>
        <Figure label={`Against the ${days} days before`}>
          <ChangeChip percent={data.receivedChange} />
        </Figure>
      </dl>

      <div className="h-52 w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={points} margin={{ top: 12, right: 8, bottom: 0, left: 0 }}>
            <defs>
              <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART.PROFIT} stopOpacity={0.32} />
                <stop offset="100%" stopColor={CHART.PROFIT} stopOpacity={0} />
              </linearGradient>
            </defs>
            <CartesianGrid stroke={CHART.GRID} strokeWidth={1} vertical={false} />
            <XAxis
              dataKey="date"
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={{ stroke: CHART.GRID }}
              interval={days <= 7 ? 0 : days <= 30 ? 6 : 14}
              tickFormatter={(value: string) => value.slice(5).replace('-', '/')}
              minTickGap={8}
            />
            <YAxis
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={56}
              tickFormatter={(value: number) => compactNumber(value)}
            />
            <Tooltip
              cursor={{ stroke: CHART.GRID }}
              content={({ active, payload }) => <ReceivedTooltip active={active} payload={payload} currency={currency} />}
            />
            <ReferenceLine y={average} stroke={CHART.AXIS_TEXT} strokeDasharray="4 4" ifOverflow="extendDomain" />
            <Area
              type="monotone"
              dataKey="value"
              stroke={CHART.PROFIT}
              strokeWidth={2.4}
              fill={`url(#${gradientId})`}
              isAnimationActive={false}
            />
            {best && best.value > 0 && (
              <ReferenceDot x={best.date} y={best.value} r={4.5} fill={CHART.SURFACE} stroke={CHART.PROFIT} strokeWidth={2.4} />
            )}
          </AreaChart>
        </ResponsiveContainer>
      </div>
      <p className="mt-2 flex flex-wrap justify-between gap-x-4 gap-y-1 text-caption text-ink-muted">
        <span>The dashed line is the average day.</span>
        {best && best.value > 0 && (
          <span>
            Best day: {formatDateKey(best.date)}, {formatMoney(best.amount, currency)}
          </span>
        )}
      </p>

      <MethodSplit methods={data.paymentMethods} total={data.receivedTotal} currency={currency} />
    </figure>
  );
}

function Figure({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-caption text-ink-muted">{label}</dt>
      <dd className="mt-0.5 text-[1.0625rem] font-extrabold tracking-[-0.02em] text-ink tabular">{children}</dd>
    </div>
  );
}

/** How the period's money arrived, as one bar split by payment method. */
function MethodSplit({
  methods,
  total,
  currency,
}: {
  methods: DashboardCharts['paymentMethods'];
  total: string;
  currency: string;
}) {
  const whole = Number(total);
  if (methods.length === 0 || whole === 0) return null;
  const colour = (index: number) => `hsl(var(${METHOD_COLOURS[index % METHOD_COLOURS.length]}))`;

  return (
    <div className="mt-4 border-t border-line-subtle pt-4">
      <p className="mb-2 flex justify-between gap-3 text-caption text-ink-muted">
        <span className="font-semibold text-ink">How it arrived</span>
        <span>By payment method</span>
      </p>
      <div aria-hidden className="flex h-2.5 gap-0.5 overflow-hidden rounded-full">
        {methods.map((method, index) => (
          <span
            key={method.method}
            className="h-full"
            style={{ width: `${(Number(method.total) / whole) * 100}%`, background: colour(index) }}
          />
        ))}
      </div>
      <ul className="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5 text-caption text-ink">
        {methods.map((method, index) => (
          <li key={method.method} className="inline-flex items-center gap-1.5">
            <span aria-hidden className="h-2.5 w-2.5 rounded-[3px]" style={{ background: colour(index) }} />
            {method.method} {formatShare(method.total, total)}
            <span className="font-semibold tabular">{formatMoney(method.total, currency)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function ReceivedTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  const point = payload?.[0]?.payload as DashboardCharts['cashCollected'][number] | undefined;
  if (!active || !point) return null;
  return (
    <div className="rounded-lg border border-line bg-surface-raised px-3 py-2 text-caption shadow-lg">
      <p className="font-semibold text-ink">{formatDateKey(point.date)}</p>
      <p className="text-ink tabular">{formatMoney(point.amount, currency)}</p>
      <p className="text-ink-muted">
        {point.receipts} receipt{point.receipts === 1 ? '' : 's'}
      </p>
    </div>
  );
}
