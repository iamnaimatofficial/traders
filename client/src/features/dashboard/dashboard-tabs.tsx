import { useEffect, useRef } from 'react';
import type { KeyboardEvent } from 'react';
import { LayoutDashboard, Package, TrendingUp, Users, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { DASHBOARD_TABS } from './dashboard.api';
import type { DashboardTab } from './dashboard.api';

const TABS: Record<DashboardTab, { label: string; icon: LucideIcon }> = {
  overview: { label: 'Overview', icon: LayoutDashboard },
  sales: { label: 'Sales', icon: TrendingUp },
  money: { label: 'Money', icon: Wallet },
  stock: { label: 'Stock', icon: Package },
  customers: { label: 'Customers', icon: Users },
};

/**
 * The dashboard's tab bar: a tablist of raised pills.
 *
 * Arrow keys, Home and End move between tabs and open them as they go, with the
 * one open tab the only one in the Tab order. The chosen pill is the brand
 * colour: navy in the light theme, emerald in the dark. On a phone the bar
 * scrolls sideways rather than wrapping, keeping the chosen tab in view.
 */
export function DashboardTabs({
  value,
  onChange,
  idBase,
}: {
  value: DashboardTab;
  onChange: (tab: DashboardTab) => void;
  /** Ties each tab to its panel: tabs are `${idBase}-tab-${tab}`, panels `${idBase}-panel-${tab}`. */
  idBase: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<DashboardTab, HTMLButtonElement>());

  // On a phone the bar is wider than the screen. Keep the chosen tab in view by
  // scrolling the bar sideways only, never the page.
  useEffect(() => {
    const bar = list.current;
    const button = buttons.current.get(value);
    if (!bar || !button) return;
    const left = button.offsetLeft;
    const right = left + button.offsetWidth;
    if (left < bar.scrollLeft) bar.scrollLeft = left - 4;
    else if (right > bar.scrollLeft + bar.clientWidth) bar.scrollLeft = right - bar.clientWidth + 4;
  }, [value]);

  const move = (event: KeyboardEvent, index: number) => {
    const last = DASHBOARD_TABS.length - 1;
    const target =
      event.key === 'ArrowRight'
        ? (index + 1) % DASHBOARD_TABS.length
        : event.key === 'ArrowLeft'
          ? (index - 1 + DASHBOARD_TABS.length) % DASHBOARD_TABS.length
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? last
              : null;
    if (target === null) return;
    event.preventDefault();
    const tab = DASHBOARD_TABS[target] as DashboardTab;
    onChange(tab);
    buttons.current.get(tab)?.focus();
  };

  return (
    <div
      ref={list}
      role="tablist"
      aria-label="Dashboard sections"
      className="relative flex max-w-full gap-1 overflow-x-auto rounded-[0.875rem] border border-line bg-surface p-1 shadow-panel [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {DASHBOARD_TABS.map((tab, index) => {
        const { label, icon: Icon } = TABS[tab];
        const selected = tab === value;
        return (
          <button
            key={tab}
            ref={(node) => {
              if (node) buttons.current.set(tab, node);
              else buttons.current.delete(tab);
            }}
            type="button"
            role="tab"
            id={`${idBase}-tab-${tab}`}
            aria-selected={selected}
            // Only the open tab's panel is in the page, so only it is pointed at.
            aria-controls={selected ? `${idBase}-panel-${tab}` : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab)}
            onKeyDown={(event) => move(event, index)}
            className={cn(
              'inline-flex shrink-0 items-center gap-2 rounded-control px-3.5 py-2 text-body-sm font-semibold transition-colors',
              selected
                ? 'bg-gradient-to-b from-brand-hover to-brand text-brand-ink shadow-button'
                : 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
            )}
          >
            <Icon aria-hidden className="h-4 w-4" />
            {label}
          </button>
        );
      })}
    </div>
  );
}
