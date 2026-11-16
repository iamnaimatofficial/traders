import type { ReportKey } from '@/features/reports/reports.api';
import { CHART_WINDOWS, DASHBOARD_TABS } from './dashboard.api';
import type { ChartWindow, DashboardTab } from './dashboard.api';

/**
 * A report opened on the same days a dashboard figure covers, so following a
 * figure lands on the statement that produced it rather than on a default range.
 */
export function reportPath(report: ReportKey, from: string, to: string): string {
  return `/reports?${new URLSearchParams({ report, from, to }).toString()}`;
}

/** Where the dashboard opens: Overview, over the last 30 days. */
export const DEFAULT_TAB: DashboardTab = 'overview';
export const DEFAULT_DAYS: ChartWindow = 30;

/** The tab an address names, or Overview for a missing or unknown one. */
export function tabFrom(value: string | null): DashboardTab {
  return DASHBOARD_TABS.find((tab) => tab === value) ?? DEFAULT_TAB;
}

/** The period an address names, or 30 days for a missing or unknown one. */
export function daysFrom(value: string | null): ChartWindow {
  return CHART_WINDOWS.find((days) => String(days) === value) ?? DEFAULT_DAYS;
}

/**
 * The query string for a tab and period, leaving the defaults out so the
 * landing view stays a plain `/`: `?tab=money`, `?tab=stock&days=7`, or `''`.
 */
export function dashboardSearch(tab: DashboardTab, days: ChartWindow): string {
  const params = new URLSearchParams();
  if (tab !== DEFAULT_TAB) params.set('tab', tab);
  if (days !== DEFAULT_DAYS) params.set('days', String(days));
  const search = params.toString();
  return search ? `?${search}` : '';
}
