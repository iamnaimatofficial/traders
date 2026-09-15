import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatMoney } from '@/lib/format';
import { useChartTheme } from './chart-theme';
import type { ChartTooltipProps } from './chart-theme';
import type { AgeingBucket, DashboardCharts } from './dashboard.api';

/**
 * Outstanding customer money, by how long since that customer last paid.
 *
 * The bands are a sequence, not a set — "31–60 days" only means anything
 * *after* "0–30" — so the colour is an ordinal ramp of one hue rather than four
 * unrelated hues. The reader sees the direction of the scale without reading a
 * legend, and swapping two bars would look wrong, which is the point.
 *
 * Not the danger scale, deliberately. Status colours are reserved for states the
 * system is reporting; these are buckets it is counting, and a shop whose credit
 * is all in the newest band should not be looking at a chart painted green.
 *
 * The bands sum to the Receivable figure in the band above: this chart is that
 * number taken apart, never a second derivation of it.
 */

const BUCKET_LABELS: Record<AgeingBucket, string> = {
  DAYS_0_30: '0–30 days',
  DAYS_31_60: '31–60 days',
  DAYS_61_90: '61–90 days',
  DAYS_90_PLUS: '90+ days / never',
};

/**
 * Short forms for the axis.
 *
 * The full labels collide at this card's width and recharts responds by
 * dropping one — which left four bars over three ticks, the middle band
 * silently unnamed. The unit moves into the axis title instead, and the full
 * wording stays in the list below, the tooltip and the table.
 */
const BUCKET_TICKS: Record<AgeingBucket, string> = {
  DAYS_0_30: '0–30',
  DAYS_31_60: '31–60',
  DAYS_61_90: '61–90',
  DAYS_90_PLUS: '90+',
};

const BUCKET_DETAIL: Record<AgeingBucket, string> = {
  DAYS_0_30: 'Paid within the last month',
  DAYS_31_60: 'Last paid one to two months ago',
  DAYS_61_90: 'Last paid two to three months ago',
  DAYS_90_PLUS: 'Last paid over three months ago, or never',
};

export function ReceivablesAgeingChart({
  data,
  currency,
}: {
  data: DashboardCharts['receivablesAgeing'];
  currency: string;
}) {
  const CHART = useChartTheme();

  const bars = data.map((band, index) => ({
    ...band,
    label: BUCKET_LABELS[band.bucket],
    tick: BUCKET_TICKS[band.bucket],
    detail: BUCKET_DETAIL[band.bucket],
    value: Number(band.total),
    fill: CHART.AGE_RAMP[index] ?? CHART.AGE_RAMP[CHART.AGE_RAMP.length - 1],
  }));

  const total = bars.reduce((sum, band) => sum + band.value, 0);
  const stale = bars
    .filter((band) => band.bucket === 'DAYS_61_90' || band.bucket === 'DAYS_90_PLUS')
    .reduce((sum, band) => sum + band.value, 0);

  return (
    <figure className="m-0">
      <figcaption className="sr-only">
        Outstanding customer balances grouped by how long since that customer last paid, totalling{' '}
        {formatMoney(total.toFixed(2), currency)}.
      </figcaption>

      <table className="sr-only">
        <caption>Outstanding by time since last payment</caption>
        <thead>
          <tr>
            <th scope="col">Band</th>
            <th scope="col">Outstanding</th>
            <th scope="col">Customers</th>
          </tr>
        </thead>
        <tbody>
          {bars.map((band) => (
            <tr key={band.bucket}>
              <th scope="row">{band.label}</th>
              <td>{formatMoney(band.total, currency)}</td>
              <td>{band.customers}</td>
            </tr>
          ))}
        </tbody>
      </table>

      <p className="text-caption text-ink-subtle">Days since that customer last paid</p>

      <div className="mt-1 h-52 w-full" aria-hidden>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={bars} margin={{ top: 4, right: 8, bottom: 0, left: 0 }} barCategoryGap="28%">
            <CartesianGrid stroke={CHART.GRID} strokeWidth={1} vertical={false} />

            <XAxis dataKey="tick" tick={CHART.AXIS_TICK} tickLine={false} axisLine={{ stroke: CHART.GRID }} />
            <YAxis
              tick={CHART.AXIS_TICK}
              tickLine={false}
              axisLine={false}
              width={56}
              tickFormatter={compactNumber}
            />

            <Tooltip
              cursor={{ fill: CHART.GRID, fillOpacity: 0.35 }}
              content={({ active, payload }) => (
                <AgeingTooltip active={active} payload={payload} currency={currency} />
              )}
            />

            <Bar
              dataKey="value"
              // Rounded on the data end only, square at the baseline, so the
              // column reads as anchored to zero.
              radius={[4, 4, 0, 0]}
              maxBarSize={24}
              isAnimationActive={false}
            >
              {bars.map((band) => (
                <Cell key={band.bucket} fill={band.fill} />
              ))}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Four bands is few enough to label each without it becoming noise, and
          it puts the figure beside the swatch for a reader who cannot use the
          ramp. The swatch carries the identity; the text stays in text tokens. */}
      <ul className="mt-3 grid grid-cols-1 gap-1.5">
        {bars.map((band) => (
          <li key={band.bucket} className="flex items-baseline justify-between gap-4 text-xs">
            <span className="flex min-w-0 items-baseline gap-2">
              <span
                aria-hidden
                className="h-2.5 w-2.5 shrink-0 translate-y-px rounded-sm"
                style={{ backgroundColor: band.fill }}
              />
              <span className="truncate text-muted-foreground">
                {band.label} · {band.customers} customer{band.customers === 1 ? '' : 's'}
              </span>
            </span>
            <span className="tabular shrink-0 font-medium text-foreground">
              {formatMoney(band.total, currency)}
            </span>
          </li>
        ))}
      </ul>

      {stale > 0 && (
        <p className="mt-3 border-t border-line-subtle pt-3 text-xs text-muted-foreground">
          <span className="tabular font-semibold text-foreground">{formatMoney(stale.toFixed(2), currency)}</span> is
          owed by customers who have not paid in over two months.
        </p>
      )}
    </figure>
  );
}

function AgeingTooltip({ active, payload, currency }: ChartTooltipProps & { currency: string }) {
  if (!active || !payload?.length) return null;
  const band = payload[0]?.payload as
    | { label: string; detail: string; total: string; customers: number }
    | undefined;
  if (!band) return null;

  return (
    <div className="rounded-md border border-border bg-card px-3 py-2 text-xs shadow-lg">
      <p className="font-medium text-foreground">{band.label}</p>
      <p className="text-muted-foreground">{band.detail}</p>
      <p className="tabular mt-1 font-semibold text-foreground">{formatMoney(band.total, currency)}</p>
      <p className="text-muted-foreground">
        {band.customers} customer{band.customers === 1 ? '' : 's'}
      </p>
    </div>
  );
}

function compactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}
