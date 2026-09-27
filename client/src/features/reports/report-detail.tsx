import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Info } from 'lucide-react';
import { Card, CardHeader } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { ReportExports, ReportFilters } from './report-controls';
import { ReportRangeBar } from './report-range-bar';
import { ReportTable } from './report-table';
import { REPORT_NOTES, cashPeriodFigures, drillThroughFor, hasNarrowingFilters, presentationFor } from './report-catalog';
import { fetchReport, reportQueryKey } from './reports.api';
import type { ReportCatalogueEntry, ReportKey, ReportQuery } from './reports.api';

/**
 * One report, on its own.
 *
 * Only the report the user asked for is built and shown. The screen used to
 * render a rail of every report beside the table; the rail is now the overview,
 * which leaves this view free to give the table the full width and to put the
 * report's own controls where they belong — above it, and nowhere else.
 *
 * The narrowings live here in component state, and the page remounts this
 * component when the report changes, which resets them. That is deliberate and
 * predates the redesign: a customer filter left over from a sales report would
 * silently narrow the next report the moment it started honouring one. The
 * period is the exception — it lives in the URL, one level up, because every
 * report means the same thing by it and carrying it across is the whole point
 * of being able to switch reports quickly.
 */

/** Everything except the period, which the page owns. */
const EMPTY_FILTERS = {
  search: '',
  customerId: 'all',
  supplierId: 'all',
  productId: 'all',
  categoryId: 'all',
} as const;

type Narrowings = { [K in keyof typeof EMPTY_FILTERS]: string };

export interface ReportDetailProps {
  reportKey: ReportKey;
  range: { from: string; to: string };
  onRangeChange: (next: { from: string; to: string }) => void;
  /** The catalogue entry for this report, when the catalogue has arrived. */
  entry: ReportCatalogueEntry | undefined;
  /** Its siblings, for switching without going back to the overview. */
  siblings: ReportCatalogueEntry[];
  overviewHref: string;
  hrefFor: (key: ReportKey) => string;
}

export function ReportDetail({
  reportKey,
  range,
  onRangeChange,
  entry,
  siblings,
  overviewHref,
  hrefFor,
}: ReportDetailProps) {
  const [narrowings, setNarrowings] = useState<Narrowings>({ ...EMPTY_FILTERS });

  // Typing must not fire one request per keystroke; every other control is a
  // discrete choice and applies at once.
  const debouncedSearch = useDebouncedValue(narrowings.search, 300);

  const query = useMemo<ReportQuery>(
    () => ({
      dateFrom: range.from,
      dateTo: range.to,
      ...narrowings,
      search: debouncedSearch,
    }),
    [range.from, range.to, narrowings, debouncedSearch],
  );

  const report = useQuery({
    queryKey: reportQueryKey(reportKey, query),
    queryFn: ({ signal }) => fetchReport(reportKey, query, signal),
    placeholderData: keepPreviousData,
  });

  const filters = report.data?.filters ?? [];
  const note = REPORT_NOTES[reportKey];
  const category = entry ? presentationFor(entry.group) : undefined;
  const drillThrough = drillThroughFor(reportKey);
  const figures = report.data ? cashPeriodFigures(report.data) : null;

  const isNarrowed = (Object.keys(EMPTY_FILTERS) as (keyof Narrowings)[]).some(
    (key) => narrowings[key] !== EMPTY_FILTERS[key],
  );

  return (
    <div className="grid grid-cols-1 gap-4">
      <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-caption text-ink-muted">
        <Link
          to={overviewHref}
          className="inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 font-medium text-ink-muted transition-colors hover:bg-surface-sunken hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
          All reports
        </Link>
        {category && (
          <>
            <span aria-hidden>/</span>
            <span>{category.label}</span>
          </>
        )}
      </nav>

      <Card>
        <CardHeader
          title={report.data?.title ?? entry?.title ?? 'Report'}
          description={report.data?.description ?? entry?.description}
          actions={<ReportExports reportKey={reportKey} query={query} disabled={report.isFetching} />}
        />

        {note && (
          <p className="flex items-start gap-2 border-b border-border bg-surface-sunken/60 px-5 py-3 text-caption text-ink-muted">
            <Info aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{note}</span>
          </p>
        )}

        {report.data && (filters.includes('dateRange') || hasNarrowingFilters(filters)) && (
          <div className="grid grid-cols-1 gap-3 border-b border-border px-5 py-4">
            {filters.includes('dateRange') && (
              <ReportRangeBar
                from={range.from}
                to={range.to}
                onChange={onRangeChange}
                rangeLabel={report.data.rangeLabel}
              />
            )}

            {hasNarrowingFilters(filters) && (
              <ReportFilters
                filters={filters}
                query={query}
                search={narrowings.search}
                onSearchChange={(value) => setNarrowings((current) => ({ ...current, search: value }))}
                onQueryChange={(key, value) => setNarrowings((current) => ({ ...current, [key]: value }))}
                onReset={() => setNarrowings({ ...EMPTY_FILTERS })}
                isFiltered={isNarrowed}
              />
            )}
          </div>
        )}

        {report.isPending && <LoadingState label="Building the report…" />}

        {report.isError && (
          <ErrorState
            message={report.error instanceof Error ? report.error.message : 'The report could not be built.'}
            onRetry={() => void report.refetch()}
          />
        )}

        {report.data && (
          <>
            {report.data.truncated && (
              <p role="status" className="border-b border-border bg-muted px-5 py-2.5 text-xs text-muted-foreground">
                Showing the first {report.data.rows.length} rows. The totals below cover only the rows shown — narrow
                the dates or filters for a complete figure.
              </p>
            )}
            {figures && (
              // Above the rows, not below: this answers "how did the period
              // go", which is the question asked before "which day".
              <dl className="grid grid-cols-2 gap-px border-b border-border bg-border md:grid-cols-4">
                {figures.map((figure) => (
                  // A `<div>` wrapper is the one element a `<dl>` may hold
                  // besides its own terms, and it may hold nothing but them —
                  // so the explanation is a block inside the definition rather
                  // than a paragraph beside it.
                  <div key={figure.label} className="bg-surface px-5 py-3">
                    <dt className="overline">{figure.label}</dt>
                    <dd>
                      <span className="tabular mt-0.5 block text-h2 text-ink">
                        {formatMoney(figure.value, report.data.currency)}
                      </span>
                      <span className="mt-0.5 block text-caption text-ink-subtle">{figure.hint}</span>
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <ReportTable result={report.data} cellLink={drillThrough} />
            <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
              {`${report.data.rangeLabel} · ${report.data.rows.length} ${
                report.data.rows.length === 1 ? 'row' : 'rows'
              } · Times shown in ${report.data.timezone}`}
            </p>
          </>
        )}
      </Card>

      {siblings.length > 0 && category && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-caption text-ink-muted">More in {category.label}:</span>
          {siblings.map((sibling) => (
            <Link
              key={sibling.key}
              to={hrefFor(sibling.key)}
              className={cn(
                'rounded-full border border-line bg-surface px-3 py-1.5 text-caption font-medium text-ink-muted',
                'transition-colors hover:bg-surface-sunken hover:text-ink',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
              )}
            >
              {sibling.title}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
