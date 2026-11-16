import { countOf, formatMoney } from '@/lib/format';
import type { SalesInsight } from './dashboard.api';

type Hours = SalesInsight['hours'];

/** The server's weekdays run from Monday, 0, to Sunday, 6. */
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

/** An hour of the day as a person says it: "8 am", "12 pm", "6 pm". */
function hourName(hour: number): string {
  return `${hour % 12 || 12} ${hour < 12 ? 'am' : 'pm'}`;
}

/** The lightest tint a cell with any sale gets, so a small hour still reads as "some". */
const FLOOR = 0.14;

/**
 * When the shop sells: a grid of weekdays against hours, each cell an emerald
 * tint scaled to the busiest one. Every cell is a table cell that names its day,
 * hour and takings for a screen reader. On a phone the grid keeps its cells at a
 * readable size and scrolls sideways inside its card rather than squeezing.
 */
export function BusyHoursHeatmap({ hours, currency, days }: { hours: Hours; currency: string; days: number }) {
  const columns = Array.from({ length: hours.to - hours.from + 1 }, (_, index) => hours.from + index);
  const cells = new Map(hours.cells.map((cell) => [`${cell.weekday}-${cell.hour}`, cell]));
  const busiest = hours.cells.reduce<Hours['cells'][number] | undefined>(
    (top, cell) => (top === undefined || Number(cell.sales) > Number(top.sales) ? cell : top),
    undefined,
  );
  const peak = Number(busiest?.sales ?? 0) || 1;

  return (
    <div>
      <div className="-mx-1 overflow-x-auto px-1 pb-1">
        {/* About 1.75rem a cell at the narrowest: wide enough to read on a phone,
            where it scrolls, and narrow enough to fit its card on a laptop. */}
        <table className="w-full min-w-[26rem] table-fixed border-separate border-spacing-[3px]">
          <caption className="sr-only">Sales by weekday and hour, last {days} days</caption>
          <thead>
            <tr>
              <td className="w-10" />
              {columns.map((hour) => (
                <th key={hour} scope="col" className="pb-1 text-center text-[0.6875rem] font-semibold text-ink-muted">
                  <span aria-hidden>{hour % 12 || 12}</span>
                  <span className="sr-only">{hourName(hour)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {WEEKDAYS.map((weekday, day) => (
              <tr key={weekday}>
                <th scope="row" className="pr-1 text-left text-caption font-semibold text-ink-muted">
                  <span aria-hidden>{weekday.slice(0, 3)}</span>
                  <span className="sr-only">{weekday}</span>
                </th>
                {columns.map((hour) => {
                  const cell = cells.get(`${day}-${hour}`);
                  const sales = Number(cell?.sales ?? 0);
                  const label = cell
                    ? `${weekday} ${hourName(hour)}, ${formatMoney(cell.sales, currency)}, ${countOf(cell.invoices, 'invoice')}`
                    : `${weekday} ${hourName(hour)}, no sales`;
                  return (
                    <td
                      key={hour}
                      title={label}
                      className={sales > 0 ? 'h-7 rounded-[5px]' : 'h-7 rounded-[5px] bg-surface-sunken'}
                      style={
                        sales > 0
                          ? { background: `hsl(var(--chart-profit) / ${FLOOR + (1 - FLOOR) * (sales / peak)})` }
                          : undefined
                      }
                    >
                      <span className="sr-only">{label}</span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-caption text-ink-muted">
        {busiest && (
          <p>
            Busiest:{' '}
            <span className="font-semibold text-ink">
              {WEEKDAYS[busiest.weekday]} {hourName(busiest.hour)}
            </span>
            , {formatMoney(busiest.sales, currency)} across {countOf(busiest.invoices, 'invoice')}
          </p>
        )}
        <p aria-hidden className="inline-flex items-center gap-1.5">
          Less
          {[0.14, 0.4, 0.7, 1].map((alpha) => (
            <span
              key={alpha}
              className="h-3 w-3 rounded-[3px]"
              style={{ background: `hsl(var(--chart-profit) / ${alpha})` }}
            />
          ))}
          More
        </p>
      </div>
    </div>
  );
}
