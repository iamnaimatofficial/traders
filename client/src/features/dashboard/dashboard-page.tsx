import { useEffect, useId, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Boxes, Plus, Wallet } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { ButtonLink } from '@/components/ui/button';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { EmptyState } from '@/components/ui/states';
import { formatLongDateKey } from '@/lib/format';
import { CHART_WINDOWS, dashboardSummaryQuery } from './dashboard.api';
import type { ChartWindow, DashboardTab } from './dashboard.api';
import { dashboardSearch, daysFrom, tabFrom } from './dashboard-links';
import { DashboardTabs } from './dashboard-tabs';
import { MoneyTab } from './money-tab';
import { OverviewTab } from './overview-tab';
import { SalesTab } from './sales-tab';

const PERIODS = CHART_WINDOWS.map((window) => ({ value: String(window), label: `${window} days` }));

/**
 * The dashboard: a heading, five tabs and one period switch.
 *
 * Every figure on it is computed by the server from persisted rows. The browser
 * formats them, and at most averages or groups one for display: receipts a day,
 * the smallest expense categories as one slice. The tab and the period live in
 * the address (`/?tab=money&days=7`,
 * defaults left out), so a reload or a shared link opens the same view. Each tab
 * fetches its own figures, and only while it is open; the bar and the switch are
 * drawn at once and never wait on any of them.
 */
export function DashboardPage() {
  const [params, setParams] = useSearchParams();
  const tab = tabFrom(params.get('tab'));
  const days = daysFrom(params.get('days'));
  const idBase = useId();
  const controls = useRef<HTMLDivElement>(null);

  // Only for the date line; Overview reads the same query, so it is one request.
  const summary = useQuery(dashboardSummaryQuery);

  // A tab or a period is a view of this page rather than a page of its own, so
  // the address is swapped in place: Back leaves the dashboard instead of
  // stepping through every tab clicked, and returning lands on the last view.
  const show = (next: { tab?: DashboardTab; days?: ChartWindow }) =>
    setParams(new URLSearchParams(dashboardSearch(next.tab ?? tab, next.days ?? days)), { replace: true });

  // A panel's "Stock tab" link is often clicked from far down Overview. Bring
  // the tab bar back into view then, so the new tab opens at its top.
  const shownTab = useRef(tab);
  useEffect(() => {
    if (shownTab.current === tab) return;
    shownTab.current = tab;
    const row = controls.current;
    if (row && row.getBoundingClientRect().top < 0) row.scrollIntoView({ block: 'start' });
  }, [tab]);

  return (
    <>
      <PageHeading
        title="Dashboard"
        // A blank line until the date arrives, so the heading never jumps.
        description={
          summary.data
            ? `${formatLongDateKey(summary.data.today)}, ${summary.data.timezone.replaceAll('_', ' ')}`
            : ' '
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {/* No role gate: all three destinations are open to Staff. The
                actions *inside* them, paying a supplier or recording a movement
                by hand, are gated on the server and on those screens. */}
            <ButtonLink to="/payments">
              <Wallet aria-hidden className="h-4 w-4 text-ink-muted" />
              Payments
            </ButtonLink>
            <ButtonLink to="/stock">
              <Boxes aria-hidden className="h-4 w-4 text-ink-muted" />
              Stock
            </ButtonLink>
            <ButtonLink to="/sales-invoices/new" variant="primary">
              <Plus aria-hidden className="h-4 w-4" />
              New sale
            </ButtonLink>
          </div>
        }
      />

      {/* One period switch for every tab, beside the tabs it scopes. Today, the
          month and the positions on Overview stay what they are whatever it says. */}
      <div
        ref={controls}
        className="mb-6 flex scroll-mt-[calc(var(--shell-header-h)+1rem)] flex-wrap items-center justify-between gap-3"
      >
        <DashboardTabs value={tab} onChange={(next) => show({ tab: next })} idBase={idBase} />
        <SegmentedControl
          label="Period"
          size="md"
          value={String(days)}
          options={PERIODS}
          onChange={(value) => show({ days: daysFrom(value) })}
        />
      </div>

      <div role="tabpanel" id={`${idBase}-panel-${tab}`} aria-labelledby={`${idBase}-tab-${tab}`}>
        {tab === 'overview' && <OverviewTab days={days} />}
        {tab === 'sales' && <SalesTab days={days} />}
        {tab === 'money' && <MoneyTab days={days} />}
        {(tab === 'stock' || tab === 'customers') && <TabOnItsWay />}
      </div>
    </>
  );
}

function TabOnItsWay() {
  return (
    <EmptyState
      title="This tab is on its way"
      description="Its figures are being added. Overview has today, the month and the period at a glance."
    />
  );
}
