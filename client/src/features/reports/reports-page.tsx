import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { PageHeading } from '@/components/app-shell';
import { Card, CardHeader } from '@/components/ui/card';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { cn } from '@/lib/cn';
import { useDebouncedValue } from '@/lib/use-debounced-value';
import { ReportControls } from './report-controls';
import { ReportTable } from './report-table';
import { REPORT_KEYS, fetchReport, fetchReportCatalogue, reportCatalogueQueryKey, reportQueryKey } from './reports.api';
import type { ReportCatalogueEntry, ReportKey, ReportQuery } from './reports.api';

/**
 * The reports screen.
 *
 * A picker of fixed reports, the controls that report honours, and its table.
 * There is no report builder: the plan rules one out, and every figure shown is
 * one the server derived, so the screen cannot drift from the ledger it
 * describes.
 */

const EMPTY_QUERY: ReportQuery = {
  dateFrom: '',
  dateTo: '',
  search: '',
  customerId: 'all',
  supplierId: 'all',
  productId: 'all',
  categoryId: 'all',
};

export function ReportsPage() {
  // `?report=` opens straight onto one, so a card elsewhere can link to "the
  // full report" and land on it rather than on whatever the default happens to
  // be. Read once as the initial value rather than held in sync: after arrival
  // the picker owns the choice, and a URL that kept overriding it would fight
  // the person using it.
  const [searchParams] = useSearchParams();
  const [reportKey, setReportKey] = useState<ReportKey>(() => {
    const requested = searchParams.get('report');
    return requested && (REPORT_KEYS as readonly string[]).includes(requested)
      ? (requested as ReportKey)
      : 'sales-daily';
  });
  const [query, setQuery] = useState<ReportQuery>(EMPTY_QUERY);
  const [search, setSearch] = useState('');

  // Typing must not fire one request per keystroke; the rest of the controls
  // are discrete choices and apply immediately.
  const debouncedSearch = useDebouncedValue(search, 300);

  const catalogue = useQuery({
    queryKey: reportCatalogueQueryKey,
    queryFn: ({ signal }) => fetchReportCatalogue(signal),
    staleTime: 30 * 60_000,
  });

  const effectiveQuery = useMemo<ReportQuery>(() => ({ ...query, search: debouncedSearch }), [query, debouncedSearch]);

  const report = useQuery({
    queryKey: reportQueryKey(reportKey, effectiveQuery),
    queryFn: ({ signal }) => fetchReport(reportKey, effectiveQuery, signal),
    placeholderData: keepPreviousData,
  });

  const groups = useMemo(() => groupReports(catalogue.data ?? []), [catalogue.data]);

  const selectReport = (key: ReportKey) => {
    setReportKey(key);
    // Filters do not carry across reports: a customer filter left over from a
    // sales report would silently narrow a stock report the moment the server
    // started honouring it.
    setQuery(EMPTY_QUERY);
    setSearch('');
  };

  const reset = () => {
    setQuery(EMPTY_QUERY);
    setSearch('');
  };

  return (
    <>
      <PageHeading
        title="Reports"
        description="Fixed reports built from the same records the screens show. Export any of them to PDF or Excel."
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[260px_minmax(0,1fr)]">
        {/*
          A rail on a wide screen; a horizontally scrolling row of chips below
          `lg`, where ten stacked entries would otherwise push the report itself
          off the bottom of the screen. Same buttons, same names, same order —
          only the axis changes.
        */}
        <Card className="h-fit max-lg:border-0 max-lg:bg-transparent max-lg:shadow-none">
          <CardHeader title="Reports" className="max-lg:hidden" />
          <nav aria-label="Reports" className="flex gap-1 overflow-x-auto p-2 lg:block">
            {catalogue.isPending && <LoadingState label="Loading reports…" />}
            {catalogue.isError && (
              <ErrorState message="The report list could not be loaded." onRetry={() => void catalogue.refetch()} />
            )}
            {groups.map(([group, entries]) => (
              <div key={group} className="flex shrink-0 gap-1 lg:mb-2 lg:block">
                {/* The group name stays in the accessibility tree at every width;
                    it is only the visible heading that a chip row has no room for. */}
                <p id={`report-group-${group}`} className="overline sr-only lg:not-sr-only lg:block lg:px-3 lg:py-1.5">
                  {group}
                </p>
                <ul aria-labelledby={`report-group-${group}`} className="flex gap-1 lg:block lg:space-y-0.5">
                  {entries.map((entry) => (
                    <li key={entry.key}>
                      <button
                        type="button"
                        onClick={() => selectReport(entry.key)}
                        aria-current={entry.key === reportKey ? 'true' : undefined}
                        className={cn(
                          'whitespace-nowrap rounded-md px-3 py-2 text-left text-body transition lg:w-full',
                          entry.key === reportKey
                            ? 'bg-brand font-semibold text-brand-ink'
                            : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
                        )}
                      >
                        {entry.title}
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </Card>

        <Card>
          <CardHeader
            title={report.data?.title ?? 'Report'}
            description={report.data?.description ?? 'Choose a report to see its figures.'}
          />

          {report.data && (
            <ReportControls
              reportKey={reportKey}
              filters={report.data.filters}
              query={effectiveQuery}
              search={search}
              onSearchChange={setSearch}
              onQueryChange={(key, value) => setQuery((current) => ({ ...current, [key]: value }))}
              onReset={reset}
              exportsDisabled={report.isFetching}
            />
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
              <ReportTable result={report.data} />
              <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
                {`${report.data.rangeLabel} · ${report.data.rows.length} ${
                  report.data.rows.length === 1 ? 'row' : 'rows'
                } · Times shown in ${report.data.timezone}`}
              </p>
            </>
          )}
        </Card>
      </div>
    </>
  );
}

/** Groups the catalogue in the order the server listed it. */
function groupReports(entries: ReportCatalogueEntry[]): [string, ReportCatalogueEntry[]][] {
  const groups = new Map<string, ReportCatalogueEntry[]>();
  for (const entry of entries) {
    const existing = groups.get(entry.group);
    if (existing) existing.push(entry);
    else groups.set(entry.group, [entry]);
  }
  return [...groups.entries()];
}
