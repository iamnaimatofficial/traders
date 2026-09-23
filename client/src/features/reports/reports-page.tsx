import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeading } from '@/components/app-shell';
import { Card } from '@/components/ui/card';
import { ReportDetail } from './report-detail';
import { ReportRangeBar } from './report-range-bar';
import { ReportsOverview } from './reports-overview';
import { REPORT_KEYS, fetchReportCatalogue, reportCatalogueQueryKey } from './reports.api';
import type { ReportKey } from './reports.api';

/**
 * The reports screen: a landing view, and one report at a time.
 *
 * There is no report builder — the plan rules one out, and every figure shown is
 * one the server derived, so the screen cannot drift from the ledger it
 * describes. What this page decides is only *which* report is on show and over
 * *what period*, and both of those live in the URL:
 *
 *     /reports                          the overview
 *     /reports?report=cash-daily        one report
 *     /reports?report=…&from=…&to=…     …over a period
 *
 * Putting them there rather than in component state buys three things that
 * matter on a shop floor: the browser's Back button steps from a report to the
 * list it was opened from, a period survives switching between reports, and a
 * useful view can be bookmarked or sent to somebody. It also keeps the deep
 * links other screens already use working unchanged — the dashboard's link to
 * the order-booker report is the same URL it always was.
 */

const isReportKey = (value: string | null): value is ReportKey =>
  value !== null && (REPORT_KEYS as readonly string[]).includes(value);

export function ReportsPage() {
  const [searchParams, setSearchParams] = useSearchParams();

  const requested = searchParams.get('report');
  const reportKey = isReportKey(requested) ? requested : null;
  const range = { from: searchParams.get('from') ?? '', to: searchParams.get('to') ?? '' };

  // Only the catalogue is fetched here. It is small, changes about once a
  // release, and both views need it — the overview to lay out the categories,
  // the detail view to name the one it is showing and to offer its siblings.
  const catalogue = useQuery({
    queryKey: reportCatalogueQueryKey,
    queryFn: ({ signal }) => fetchReportCatalogue(signal),
    staleTime: 30 * 60_000,
  });

  const [search, setSearch] = useState('');

  const entries = useMemo(() => catalogue.data ?? [], [catalogue.data]);
  const entry = entries.find((candidate) => candidate.key === reportKey);
  const siblings = useMemo(
    () => (entry ? entries.filter((other) => other.group === entry.group && other.key !== entry.key) : []),
    [entries, entry],
  );

  /** A link to a report, carrying the period so it is not lost on the way in. */
  const hrefFor = (key: ReportKey) => {
    const params = new URLSearchParams({ report: key });
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    return `/reports?${params.toString()}`;
  };

  const overviewHref = () => {
    const params = new URLSearchParams();
    if (range.from) params.set('from', range.from);
    if (range.to) params.set('to', range.to);
    const queryString = params.toString();
    return queryString ? `/reports?${queryString}` : '/reports';
  };

  // `replace`, so adjusting the period does not fill the history with steps
  // the Back button then has to be pressed through to leave the report.
  const setRange = (next: { from: string; to: string }) => {
    const params = new URLSearchParams(searchParams);
    if (next.from) params.set('from', next.from);
    else params.delete('from');
    if (next.to) params.set('to', next.to);
    else params.delete('to');
    setSearchParams(params, { replace: true });
  };

  return (
    <>
      <PageHeading
        title="Reports & analytics"
        description={
          reportKey
            ? 'Figures built from the same records the screens show. Print any report or export it to PDF or Excel.'
            : 'How the shop is doing over the period you choose, and every report behind those figures.'
        }
      />

      {reportKey ? (
        // Keyed by the report so its narrowings are reset by the remount rather
        // than by an effect watching for a change it has already rendered once.
        <ReportDetail
          key={reportKey}
          reportKey={reportKey}
          range={range}
          onRangeChange={setRange}
          entry={entry}
          siblings={siblings}
          overviewHref={overviewHref()}
          hrefFor={hrefFor}
        />
      ) : (
        <div className="grid grid-cols-1 gap-6">
          <Card className="px-5 py-4">
            <ReportRangeBar from={range.from} to={range.to} onChange={setRange} />
          </Card>

          <ReportsOverview
            range={range}
            search={search}
            onSearchChange={setSearch}
            catalogue={catalogue.data}
            isPending={catalogue.isPending}
            isError={catalogue.isError}
            onRetry={() => void catalogue.refetch()}
            hrefFor={hrefFor}
          />
        </div>
      )}
    </>
  );
}
