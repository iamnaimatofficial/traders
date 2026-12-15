import { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import {
  ArrowDownToLine,
  ArrowUpFromLine,
  ChevronRight,
  FileText,
  HandCoins,
  Search,
  Star,
  TrendingUp,
  TriangleAlert,
} from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/field';
import { StatGrid, StatTile } from '@/components/ui/stat-tile';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/cn';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useCurrentUser, useSession } from '@/features/auth/session';
import { categorise } from './report-catalog';
import { usePinnedReports } from './report-pins';
import { fetchReport, reportQueryKey } from './reports.api';
import type { ReportCatalogueEntry, ReportKey, ReportQuery, ReportResult } from './reports.api';

/**
 * The Reports landing screen.
 *
 * Two jobs, in this order: tell the owner how the shop is doing over the period
 * they picked, and get them to the right report in one move. Everything else on
 * this screen is in service of one of those two.
 *
 * ## Where the headline figures come from
 *
 * Every card is the **server's own total for a real report**, and the card links
 * to that report. Nothing here is derived, combined or re-added: the figure on
 * the card is the figure at the foot of the report it opens, because the server
 * computed both.
 *
 * The card asks for the report without its narrowings, so the request is not
 * byte-for-byte the one the report view makes and opening a card does cost a
 * second round trip. That is the price of the cards being the reports' own
 * totals rather than a summary endpoint of their own, which could drift.
 *
 * Two figures are deliberately kept apart. *Sales* is what was invoiced, credit
 * included; *cash received* is what reached the till, whatever it was against.
 * They answer different questions and a shop that sells on credit will always
 * see them differ — so they are separate cards with separate wording, never one
 * blended number.
 */

interface SummaryRange {
  from: string;
  to: string;
}

export interface ReportsOverviewProps {
  range: SummaryRange;
  search: string;
  onSearchChange: (value: string) => void;
  catalogue: ReportCatalogueEntry[] | undefined;
  isPending: boolean;
  isError: boolean;
  onRetry: () => void;
  /** Builds the link that opens a report, carrying the period with it. */
  hrefFor: (key: ReportKey) => string;
}

export function ReportsOverview({
  range,
  search,
  onSearchChange,
  catalogue,
  isPending,
  isError,
  onRetry,
  hrefFor,
}: ReportsOverviewProps) {
  const term = search.trim().toLowerCase();
  // Pins are per user, not per browser: a shop counter is shared.
  const user = useCurrentUser();
  const pins = usePinnedReports(user.id);

  const categories = useMemo(() => categorise(catalogue ?? []), [catalogue]);

  // In the order they were pinned, and only the ones the catalogue still lists.
  const pinned = useMemo(
    () => pins.keys.flatMap((key) => (catalogue ?? []).filter((entry) => entry.key === key)),
    [pins.keys, catalogue],
  );

  // Searching flattens the list: a name typed into the box is a question about
  // one report, and answering it with six headings to read through is worse
  // than answering it with a list.
  const matches = useMemo(() => {
    if (!term) return [];
    return categories.flatMap((category) =>
      category.reports
        .filter((report) =>
          `${report.title} ${report.description} ${category.label} ${category.group}`.toLowerCase().includes(term),
        )
        .map((report) => ({ report, categoryLabel: category.label })),
    );
  }, [categories, term]);

  return (
    <div className="grid grid-cols-1 gap-6">
      {/* Two named landmarks rather than one long page: "the figures" and "the
          reports" are the two things on this screen, and naming them lets a
          screen-reader user jump to either instead of walking the whole list. */}
      <section aria-label="Headline figures">
        <SummaryCards range={range} hrefFor={hrefFor} />
      </section>

      {/* Only when there is something pinned and nothing typed: during a search
          the answer is the search, and a band of shortcuts above it is in the
          way. */}
      {pinned.length > 0 && term === '' && (
        <section aria-labelledby="reports-pinned-heading" className="grid grid-cols-1 gap-3">
          <h2 id="reports-pinned-heading" className="text-h2">
            Pinned
          </h2>
          <Card className="p-2">
            <ul className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {pinned.map((report) => (
                <li key={report.key}>
                  <ReportRow
                    to={hrefFor(report.key)}
                    report={report}
                    pinned
                    onTogglePin={() => pins.toggle(report.key)}
                  />
                </li>
              ))}
            </ul>
          </Card>
        </section>
      )}

      <section aria-labelledby="reports-catalogue-heading" className="grid grid-cols-1 gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="reports-catalogue-heading" className="text-h2">
            All reports
          </h2>
          <label className="relative flex min-w-56 flex-1 items-center sm:max-w-xs sm:flex-none">
            <span className="sr-only">Search reports</span>
            <Search aria-hidden className="pointer-events-none absolute left-3 h-4 w-4 text-ink-subtle" />
            <Input
              type="search"
              value={search}
              onChange={(event) => onSearchChange(event.target.value)}
              placeholder="Search reports"
              className="h-10 pl-9 text-body-sm sm:h-9"
            />
          </label>
        </div>

        {isPending && <LoadingState label="Loading reports…" />}
        {isError && <ErrorState message="The report list could not be loaded." onRetry={onRetry} />}

        {!isPending && !isError && term !== '' && (
          <Card className="p-2">
            {matches.length === 0 ? (
              <p className="px-3 py-6 text-center text-body-sm text-ink-muted">
                No report matches “{search.trim()}”. Try a word from the report’s name, such as “cash”, “stock” or
                “profit”.
              </p>
            ) : (
              <ul className="grid grid-cols-1 gap-1">
                {matches.map(({ report, categoryLabel }) => (
                  <li key={report.key}>
                    <ReportRow
                      to={hrefFor(report.key)}
                      report={report}
                      badge={categoryLabel}
                      pinned={pins.isPinned(report.key)}
                      onTogglePin={() => pins.toggle(report.key)}
                    />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        )}

        {!isPending && !isError && term === '' && (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:items-start">
            {categories.map((category) => {
              const Icon = category.icon;
              return (
                <Card key={category.group} className="overflow-hidden">
                  <div className="flex items-start gap-3 border-b border-border px-5 py-4">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-surface-sunken text-ink-muted">
                      <Icon aria-hidden className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h3 className="text-body font-semibold text-ink">{category.label}</h3>
                      <p className="mt-0.5 text-caption text-ink-muted">{category.description}</p>
                    </div>
                    <span className="shrink-0 text-caption text-ink-subtle">
                      {category.reports.length} {category.reports.length === 1 ? 'report' : 'reports'}
                    </span>
                  </div>

                  <ul className="grid grid-cols-1 gap-1 p-2">
                    {category.reports.map((report) => (
                      <li key={report.key}>
                        <ReportRow
                          to={hrefFor(report.key)}
                          report={report}
                          pinned={pins.isPinned(report.key)}
                          onTogglePin={() => pins.toggle(report.key)}
                        />
                      </li>
                    ))}
                  </ul>
                </Card>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}

/**
 * One report in a list: its name, what it answers, a way in, and a pin.
 *
 * The pin is a sibling of the link rather than inside it — a button nested in
 * an anchor is not valid HTML and behaves differently in every browser — so the
 * row is a container holding two controls with two jobs.
 */
function ReportRow({
  to,
  report,
  badge,
  pinned,
  onTogglePin,
}: {
  to: string;
  report: ReportCatalogueEntry;
  badge?: string;
  pinned: boolean;
  onTogglePin: () => void;
}) {
  return (
    <div className="group flex items-center gap-1 rounded-md transition-colors hover:bg-surface-sunken">
      <ReportLink to={to} report={report} badge={badge} />
      <button
        type="button"
        onClick={onTogglePin}
        aria-pressed={pinned}
        aria-label={pinned ? `Unpin ${report.title}` : `Pin ${report.title}`}
        className={cn(
          'mr-2 grid h-8 w-8 shrink-0 place-items-center rounded-md transition-colors',
          'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
          pinned ? 'text-accent' : 'text-ink-subtle opacity-0 hover:text-ink group-hover:opacity-100',
          // Never hidden from the keyboard: opacity-0 keeps it in the tab order
          // and focus brings it back into view, which a `hidden` variant would
          // not.
          'focus-visible:opacity-100',
        )}
      >
        <Star aria-hidden className={cn('h-4 w-4', pinned && 'fill-current')} />
      </button>
    </div>
  );
}

function ReportLink({ to, report, badge }: { to: string; report: ReportCatalogueEntry; badge?: string }) {
  return (
    <Link
      to={to}
      className={cn(
        'flex min-w-0 flex-1 items-center gap-3 rounded-md px-3 py-2.5',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
      )}
    >
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className="text-body-sm font-medium text-ink">{report.title}</span>
          {badge && <span className="text-caption text-ink-subtle">{badge}</span>}
        </span>
        {/* Clamped rather than truncated: two lines is enough for every
            description the server sends, and a mid-word cut on a phone reads as
            a broken sentence. */}
        <span className="mt-0.5 line-clamp-2 block text-caption text-ink-muted">{report.description}</span>
      </span>
      <ChevronRight
        aria-hidden
        className="h-4 w-4 shrink-0 text-ink-subtle transition-transform group-hover:translate-x-0.5"
      />
    </Link>
  );
}

/**
 * The headline figures.
 *
 * Five requests, six figures — the two cash figures come from one report.
 *
 * The last two take no period. An outstanding balance and a shelf count are
 * positions, not flows: there is no such thing as "what was owed during
 * September". Both cards say so on their face rather than leaving the reader to
 * wonder whether the period applied.
 */
function SummaryCards({ range, hrefFor }: { range: SummaryRange; hrefFor: (key: ReportKey) => string }) {
  const sales = useSummaryReport('sales-daily', range);
  const cash = useSummaryReport('cash-daily', range);
  const { can } = useSession();
  const seesCosts = can(PERMISSIONS.COSTS_VIEW);
  const profit = useSummaryReport('profit', range, seesCosts);
  const owing = useSummaryReport('credit-customers', { from: '', to: '' });
  const lowStock = useSummaryReport('stock-low', { from: '', to: '' });

  const currency = sales.data?.currency ?? cash.data?.currency ?? 'PKR';

  return (
    // Six figures come out as two rows of three (StatGrid keeps rows even):
    // six money figures in one row are narrower than the figures themselves
    // on a 1280px screen, and two rows read as two groups — the period's
    // flows, then where the shop stands.
    <StatGrid className="mb-0">
      <StatTile
        icon={FileText}
        tint="indigo"
        label="Sales"
        value={money(sales, 'total', currency)}
        detail={detailFor(sales, (result) => {
          const invoices = Number(result.totals.invoices ?? 0);
          return `${invoices} ${invoices === 1 ? 'invoice' : 'invoices'}, credit included`;
        })}
        to={hrefFor('sales-daily')}
      />

      <StatTile
        icon={ArrowDownToLine}
        tint="emerald"
        label="Cash received"
        value={money(cash, 'in', currency)}
        detail={detailFor(cash, () => 'Into the till, by any cash method')}
        to={hrefFor('cash-daily')}
      />

      <StatTile
        icon={ArrowUpFromLine}
        tint="amber"
        label="Cash paid out"
        value={money(cash, 'out', currency)}
        detail={detailFor(cash, () => 'Suppliers and expenses paid in cash')}
        to={hrefFor('cash-daily')}
      />

      {seesCosts && (
        <StatTile
          icon={TrendingUp}
          tint="emerald"
          label="Gross profit"
          value={money(profit, 'grossProfit', currency)}
          detail={detailFor(profit, () => 'Sales less cost of goods, before expenses')}
          to={hrefFor('profit')}
        />
      )}

      <StatTile
        icon={HandCoins}
        tint="amber"
        label="Customers owe"
        value={money(owing, 'balance', currency)}
        detail={detailFor(owing, (result) => {
          const parties = result.rows.length;
          return `${parties} ${parties === 1 ? 'customer' : 'customers'}, as it stands today`;
        })}
        to={hrefFor('credit-customers')}
      />

      <StatTile
        icon={TriangleAlert}
        tint="amber"
        label="Low stock"
        // Amber for the count, not red: at-or-below threshold is a reorder
        // prompt, not a fault. A shop with a healthy list of slow movers on
        // minimum stock should not see an alarm every morning.
        tone={(lowStock.data?.rows.length ?? 0) > 0 ? 'warning' : 'default'}
        emphasis="secondary"
        value={count(lowStock)}
        detail={detailFor(lowStock, (result) => {
          const products = result.rows.length;
          return products === 0
            ? 'Nothing at its threshold today'
            : `${products === 1 ? 'Product' : 'Products'} at or below threshold today`;
        })}
        to={hrefFor('stock-low')}
      />
    </StatGrid>
  );
}

type SummaryQuery = ReturnType<typeof useSummaryReport>;

/**
 * One report, fetched for its totals.
 *
 * `keepPreviousData` on purpose: changing the period should redraw the figures
 * when they arrive, not empty all five cards in the meantime.
 */
function useSummaryReport(key: ReportKey, range: SummaryRange, enabled = true) {
  const query: ReportQuery = { dateFrom: range.from, dateTo: range.to };
  return useQuery({
    queryKey: reportQueryKey(key, query),
    queryFn: ({ signal }) => fetchReport(key, query, signal),
    enabled,
    placeholderData: keepPreviousData,
    staleTime: 60_000,
  });
}

/** A total, formatted — or the tile's own em-dash while it is unknown. */
function money(query: SummaryQuery, column: string, currency: string): string | undefined {
  const total = query.data?.totals[column];
  return total === undefined ? undefined : formatMoney(total, currency);
}

/**
 * How many rows a report returned.
 *
 * The figure for a report that answers "which ones" rather than "how much" —
 * the count is the answer, and it is the length of the list the report itself
 * shows, so the card cannot say four while the report lists five.
 */
function count(query: SummaryQuery): string | undefined {
  return query.data === undefined ? undefined : String(query.data.rows.length);
}

/**
 * The line under a figure.
 *
 * A failure is reported here rather than swallowed: a card that silently shows
 * an em-dash is indistinguishable from a shop that took no money that day.
 */
function detailFor(query: SummaryQuery, line: (result: ReportResult) => string): string | undefined {
  if (query.isError) return 'Could not be loaded';
  if (!query.data) return undefined;
  if (query.data.truncated) return 'Partial — open the report for the full figure';
  return line(query.data);
}
