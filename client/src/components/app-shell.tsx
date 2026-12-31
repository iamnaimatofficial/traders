import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, LogOut, Menu, PanelLeftClose, PanelLeftOpen, Plus, Search, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import { initialsOf } from '@/lib/brand-config';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { useRecoveryAttention } from '@/features/recovery/recovery-attention';
import { CashCounter } from '@/features/cash-count/cash-counter';
import { usePendingBookings } from '@/features/bookings/use-pending-bookings';
import { PERMISSIONS } from '@/features/auth/permissions';
import { PersonAvatar } from '@/components/ui/person-avatar';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { useSession } from '@/features/auth/session';
import { OfflineSync } from '@/features/offline/offline-sync';
import { ConnectionBanner, OutboxButton } from '@/features/offline/outbox-panel';
import { CommandPalette } from './command-palette';
import { NAV_GROUPS, canOpen, crumbsFor } from './nav-model';
import type { NavItem } from './nav-model';

/** What a sidebar count is a count of, read after the number by a screen reader. */
const BADGE_LABELS: Record<NonNullable<NavItem['badge']>, string> = {
  recoveryAttention: 'customers need a visit',
  pendingBookings: 'orders waiting',
};

/**
 * The authenticated application shell.
 *
 * Three surfaces share one nav model (`nav-model.ts`): the sidebar, the header
 * breadcrumb and the command palette. The sidebar draws entirely from
 * `--sidebar-*` tokens rather than `opacity-*` over raw white — opacity on text
 * composites to a value that cannot be measured at authoring time, which is the
 * usual reason a dark sidebar quietly fails a contrast audit.
 */

const RAIL_PREFERENCE = 'nt.sidebar.collapsed';

/**
 * Read once, synchronously, when the component first mounts.
 *
 * Doing this in an effect instead would render the expanded sidebar and then
 * collapse it, so a user who prefers the rail sees a flash of the wrong layout
 * on every single page load. Storage throws in private mode and when site data
 * is blocked, so the read is guarded and simply falls back to expanded.
 */
function readRailPreference(): boolean {
  try {
    return window.localStorage.getItem(RAIL_PREFERENCE) === '1';
  } catch {
    return false;
  }
}

function writeRailPreference(collapsed: boolean): void {
  try {
    window.localStorage.setItem(RAIL_PREFERENCE, collapsed ? '1' : '0');
  } catch {
    // A stored preference is a convenience, never a requirement.
  }
}

export function AppShell() {
  const { user, can, signOut } = useSession();
  const navigate = useNavigate();
  const location = useLocation();

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [collapsed, setCollapsed] = useState(readRailPreference);

  /**
   * Navigating on a small screen dismisses the drawer.
   *
   * Handled on the click rather than by watching the pathname in an effect: the
   * effect version writes state after a render has already committed, which is
   * both a frame late and the thing `react-hooks/set-state-in-effect` warns
   * about. The drawer's nav is a single container, so one delegated handler
   * covers every destination in it.
   */
  const dismissDrawerOnNavigate = () => setDrawerOpen(false);

  // The palette is a global affordance, so its shortcut is the one listener the
  // shell owns. Bound to the document because it must work regardless of what
  // holds focus, and it deliberately does nothing while a text field is being
  // typed into unless the modifier is held.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const canSee = useCallback((item: NavItem) => canOpen(item, user?.permissions ?? []), [user]);

  // Counts for the items that carry a badge, fetched only when that item is
  // visible to this user. A count that cannot load leaves the badge off.
  const showsRecoveryBadge = NAV_GROUPS.some((group) =>
    group.items.some((item) => item.badge === 'recoveryAttention' && canSee(item)),
  );
  const recoveryAttention = useRecoveryAttention(Boolean(user) && showsRecoveryBadge);
  const showsBookingBadge = NAV_GROUPS.some((group) =>
    group.items.some((item) => item.badge === 'pendingBookings' && canSee(item)),
  );
  const pendingBookings = usePendingBookings(Boolean(user) && showsBookingBadge);
  const badgeCounts: Record<NonNullable<NavItem['badge']>, number | undefined> = { recoveryAttention, pendingBookings };

  // On a short window the list scrolls: the current page is brought into view,
  // because a highlight out of sight is no highlight.
  useEffect(() => {
    document
      .querySelectorAll('[data-nav-scroll] [aria-current="page"]')
      .forEach((link) => link.scrollIntoView({ block: 'nearest' }));
  }, [location.pathname, drawerOpen, collapsed, user]);

  // The shop's own name, as set in Settings → Business. Until it has loaded, or
  // if this user may not read it, the name this build was made for stands in.
  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    enabled: Boolean(user),
  });
  const shopName = business.data?.name || APP_NAME;
  const shopMark = business.data?.name ? initialsOf(business.data.name) : APP_SHORT_NAME;

  if (!user) return null;

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const toggleRail = () => {
    setCollapsed((current) => {
      writeRailPreference(!current);
      return !current;
    });
  };

  const crumbs = crumbsFor(location.pathname);

  const visibleGroups = NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter(canSee) })).filter(
    (group) => group.items.length > 0,
  );
  const scrollingGroups = visibleGroups.filter((group) => !group.pinned);
  const pinnedGroups = visibleGroups.filter((group) => group.pinned);

  const rows = (items: NavItem[]) =>
    items.map((item) => (
      <li key={item.to}>
        <NavRow item={item} collapsed={collapsed} count={item.badge ? badgeCounts[item.badge] : undefined} />
      </li>
    ));

  const railLabel = collapsed ? 'Expand navigation' : 'Collapse navigation';

  const sidebar = (
    <div className="flex h-full flex-col">
      <div
        className={cn(
          'flex h-header shrink-0 items-center gap-2.5 px-4',
          // The rail is too narrow for the mark and the button side by side.
          collapsed && 'lg:h-auto lg:flex-col lg:gap-2 lg:px-2 lg:py-3',
        )}
      >
        <NavLink to="/" className="flex min-w-0 items-center gap-2.5 rounded-control">
          {/* Navy ink, not white: the tile is emerald in both themes, where white
              measures 2.5:1. `--accent-solid-ink` exists for exactly this pairing. */}
          <span className="grid grid-cols-1 h-8 w-8 shrink-0 place-items-center rounded-lg bg-sidebar-brand text-caption font-extrabold text-accent-solid-ink">
            {shopMark}
          </span>
          <span className={cn('min-w-0', collapsed && 'lg:hidden')}>
            <span className="line-clamp-2 text-body font-semibold leading-tight tracking-tight text-sidebar-ink" title={shopName}>
              {shopName}
            </span>
          </span>
        </NavLink>
        <button
          type="button"
          onClick={toggleRail}
          aria-expanded={!collapsed}
          aria-controls="primary-nav"
          aria-label={railLabel}
          title={railLabel}
          className={cn(
            'ml-auto hidden h-8 w-8 shrink-0 place-items-center rounded-lg text-sidebar-ink-subtle transition hover:bg-sidebar-hover hover:text-sidebar-ink lg:grid',
            collapsed && 'lg:ml-0',
          )}
        >
          {collapsed ? <PanelLeftOpen aria-hidden className="h-4 w-4" /> : <PanelLeftClose aria-hidden className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          className="ml-auto rounded-md p-1 text-sidebar-ink-muted transition hover:text-sidebar-ink lg:hidden"
          aria-label="Close navigation"
        >
          <X aria-hidden className="h-5 w-5" />
        </button>
      </div>

      <nav id="primary-nav" aria-label="Primary" className="flex min-h-0 flex-1 flex-col">
        {/* `relative` keeps the screen-reader-only text of the rail inside the scroller. */}
        <div data-nav-scroll className="sidebar-scroll relative min-h-0 flex-1 overflow-y-auto px-3 py-1">
          {scrollingGroups.map((group) => {
            const headingId = `nav-group-${group.id}`;

            return (
              <div key={group.id}>
                {group.label && (
                  <p
                    id={headingId}
                    className={cn(
                      'px-3 pb-1.5 pt-4 text-caption font-semibold text-sidebar-ink-subtle',
                      // In rail mode the heading is kept for screen readers and
                      // replaced visually by the divider above the group.
                      collapsed && 'lg:sr-only',
                    )}
                  >
                    {group.label}
                  </p>
                )}
                {group.label && collapsed && <hr className="mx-2 my-2.5 hidden border-sidebar-line lg:block" />}
                <ul aria-labelledby={group.label ? headingId : undefined} className="space-y-1">
                  {rows(group.items)}
                </ul>
              </div>
            );
          })}
        </div>

        {/* Outside the scroller, so it is one click away however short the window. */}
        {pinnedGroups.map((group) => (
          <ul
            key={group.id}
            aria-label={group.label ?? undefined}
            className="shrink-0 space-y-1 border-t border-sidebar-line px-3 py-2"
          >
            {rows(group.items)}
          </ul>
        ))}
      </nav>

      <div
        className={cn(
          'flex shrink-0 items-center gap-2.5 px-4 pb-3 pt-2',
          // With nothing pinned, this line is what parts the list from the person.
          pinnedGroups.length === 0 && 'border-t border-sidebar-line pt-3',
          collapsed && 'lg:flex-col lg:gap-1.5 lg:px-2',
        )}
      >
        <Link
          to="/profile"
          aria-label={`Your profile: ${user.name}`}
          title={collapsed ? user.name : 'Your profile'}
          className={cn(
            'flex min-w-0 flex-1 items-center gap-2.5 rounded-lg transition hover:bg-sidebar-hover',
            collapsed && 'lg:flex-none',
          )}
        >
          <PersonAvatar
            name={user.name}
            picturePath={user.picturePath}
            className="h-8 w-8 bg-sidebar-active text-caption text-sidebar-ink"
          />
          <span className={cn('min-w-0 flex-1', collapsed && 'lg:hidden')}>
            {/* `title` gives the truncated name an accessible full-value path. */}
            <span className="block truncate text-body-sm font-medium text-sidebar-ink" title={user.name}>
              {user.name}
            </span>
            {/* Whatever the business called the role, not a name compiled in here. */}
            <span className="block truncate text-caption text-sidebar-ink-subtle" title={user.role.name}>
              {user.role.name}
            </span>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => void handleSignOut()}
          className="grid grid-cols-1 h-8 w-8 shrink-0 place-items-center rounded-lg text-sidebar-ink-subtle transition hover:bg-sidebar-hover hover:text-sidebar-ink"
          aria-label="Sign out"
          title="Sign out"
        >
          <LogOut aria-hidden className="h-4 w-4" />
        </button>
      </div>
    </div>
  );

  return (
    <div
      className="min-h-screen bg-canvas"
      style={{ '--shell-sidebar-w': collapsed ? 'var(--shell-rail-w)' : '16rem' } as CSSProperties}
    >
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      <aside
        data-surface="sidebar"
        className="fixed inset-y-0 left-0 z-sidebar hidden w-sidebar bg-sidebar-surface transition-[width] lg:block"
      >
        {sidebar}
      </aside>

      <NavDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} onNavigate={dismissDrawerOnNavigate}>
        {sidebar}
      </NavDrawer>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} canSee={canSee} />

      {/* `shell-column` holds still under a screen that asks to fill the window. */}
      <div className="shell-column transition-[padding] lg:pl-sidebar">
        <header className="sticky top-0 z-header flex h-header items-center gap-3 border-b border-line bg-surface/85 px-4 backdrop-blur md:px-6">
          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="grid grid-cols-1 h-9 w-9 shrink-0 place-items-center rounded-md border border-line text-ink-muted transition hover:bg-surface-sunken hover:text-ink lg:hidden"
            aria-label="Open navigation"
          >
            <Menu aria-hidden className="h-5 w-5" />
          </button>

          {crumbs.length > 0 && (
            <nav aria-label="Breadcrumb" className="hidden min-w-0 sm:block">
              <ol className="flex items-center gap-1.5 text-body-sm">
                {crumbs.map((crumb, index) => (
                  <li key={crumb.label} className="flex min-w-0 items-center gap-1.5">
                    {index > 0 && <ChevronRight aria-hidden className="h-3.5 w-3.5 shrink-0 text-ink-subtle" />}
                    {crumb.to ? (
                      <Link to={crumb.to} className="truncate rounded text-ink-muted transition hover:text-ink">
                        {crumb.label}
                      </Link>
                    ) : (
                      <span
                        className={cn('truncate', index === crumbs.length - 1 ? 'font-medium text-ink' : 'text-ink-muted')}
                        aria-current={index === crumbs.length - 1 ? 'page' : undefined}
                      >
                        {crumb.label}
                      </span>
                    )}
                  </li>
                ))}
              </ol>
            </nav>
          )}

          {/* `min-w-0 truncate` so the title yields space to the controls on a
              narrow phone rather than pushing them off the edge. */}
          <span className="min-w-0 truncate text-body font-semibold tracking-tight sm:hidden">{shopName}</span>

          <div className="ml-auto flex shrink-0 items-center gap-2">
            <OutboxButton />
            <ThemeToggle />

            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="flex h-9 items-center gap-2 rounded-control border border-line bg-surface-sunken px-3 text-body-sm text-ink-subtle shadow-sunken transition hover:text-ink lg:w-72"
              aria-label="Search screens and invoices"
            >
              <Search aria-hidden className="h-4 w-4 shrink-0" />
              <span className="hidden truncate lg:inline">Search screens and invoices</span>
              <kbd className="ml-auto hidden shrink-0 whitespace-nowrap rounded border border-line bg-surface px-1.5 py-0.5 text-overline shadow-xs lg:inline">
                Ctrl K
              </kbd>
            </button>

            {can(PERMISSIONS.CASH_COUNT) && <CashCounter key={user.id} user={user} shopName={shopName} />}

            {(can(PERMISSIONS.INVOICES_CREATE) || can(PERMISSIONS.ORDERS_BOOK)) && (
              <Link
                to={can(PERMISSIONS.INVOICES_CREATE) ? '/sales-invoices/new' : '/order-booking'}
                className="inline-flex h-9 items-center gap-1.5 rounded-control bg-gradient-to-b from-brand-hover to-brand px-3 text-body-sm font-semibold text-brand-ink shadow-button transition hover:from-brand active:to-brand-active"
              >
                <Plus aria-hidden className="h-4 w-4" />
                <span className="hidden sm:inline">{can(PERMISSIONS.INVOICES_CREATE) ? 'New sale' : 'Book order'}</span>
              </Link>
            )}
          </div>
        </header>

        {/* Under the header rather than inside it, so it pushes the page down
            instead of covering the first row of whatever screen is open. */}
        <ConnectionBanner />
        <OfflineSync />

        {/*
          `tabIndex={-1}` is required for the skip link: without it Safari and
          Firefox move the scroll position but leave focus at the top of the
          document, so the next Tab starts over.
        */}
        <main id="main-content" tabIndex={-1} className="mx-auto max-w-shell px-4 py-6 md:px-8 md:py-8">
          <Outlet />
        </main>
      </div>
    </div>
  );
}

/** One destination: its icon, its name and, where there is one, a count. */
function NavRow({ item, collapsed, count }: { item: NavItem; collapsed: boolean; count: number | undefined }) {
  const { to, label, icon: Icon, available, badge } = item;
  // Taller below `lg`, where the list is in the drawer and worked with a thumb.
  const row = cn(
    'flex h-11 items-center gap-3 rounded-lg px-3 text-body font-medium lg:h-10',
    collapsed && 'lg:justify-center lg:px-0',
  );

  if (!available) {
    return (
      <span aria-disabled title="Available in a later release" className={cn(row, 'cursor-not-allowed text-sidebar-ink-subtle')}>
        <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" />
        <span className={cn('truncate', collapsed && 'lg:sr-only')}>{label}</span>
        <span className={cn('ml-auto text-caption', collapsed && 'lg:hidden')}>Soon</span>
      </span>
    );
  }

  return (
    <NavLink
      to={to}
      end={to === '/'}
      title={collapsed ? label : undefined}
      className={({ isActive }) =>
        cn(
          row,
          'transition',
          // The brand's own colour, so where you are is the loudest thing on the
          // navy. Navy ink on it: white on this emerald measures only 2.5:1.
          isActive
            ? 'bg-sidebar-brand font-semibold text-accent-solid-ink'
            : 'text-sidebar-ink-muted hover:bg-sidebar-hover hover:text-sidebar-ink',
        )
      }
    >
      {({ isActive }) => (
        <>
          <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" />
          <span className={cn('truncate', collapsed && 'lg:sr-only')}>{label}</span>
          {badge && (count ?? 0) > 0 && (
            <span
              className={cn(
                'ml-auto rounded-full px-1.5 text-[0.6875rem] font-bold leading-[1.125rem]',
                // An emerald count would vanish on the emerald row, so there it turns round.
                isActive ? 'bg-accent-solid-ink text-sidebar-marker' : 'bg-sidebar-marker text-accent-solid-ink',
                collapsed && 'lg:hidden',
              )}
            >
              <span aria-hidden>{count}</span>
              {/* One string, so the link is read "Recovery: 3 customers need a visit". */}
              <span className="sr-only">{`: ${count} ${BADGE_LABELS[badge]}`}</span>
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

/**
 * The mobile navigation drawer.
 *
 * Built on the native `<dialog>` element, which supplies the focus trap, the top
 * layer, an inert background, Escape handling and focus restoration on close.
 * The previous implementation had none of those, and its backdrop was a
 * focusable button placed before the drawer in DOM order, so the first Tab after
 * opening landed on the backdrop rather than on the navigation.
 */
function NavDrawer({
  open,
  onClose,
  onNavigate,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onNavigate: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  return (
    <dialog
      ref={ref}
      data-surface="sidebar"
      aria-label="Navigation"
      onCancel={(event) => {
        // Prevented so React remains the owner of `open`; the element must not
        // close itself out from under our state.
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current) onClose();
      }}
      className={cn(
        'm-0 mr-auto h-dvh max-h-none w-72 max-w-none rounded-none border-0 bg-sidebar-surface p-0 text-sidebar-ink',
        'backdrop:bg-overlay/50 open:animate-slide-in-left lg:hidden',
      )}
    >
      {/* Children are mounted only while open, so the drawer holds no stale
          focus target and no duplicate nav landmark in the accessibility tree. */}
      {/* One delegated handler: any link activated inside the drawer closes it. */}
      {open && (
        <div className="contents" onClick={onNavigate}>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** Page title block. Rendered by each screen at the top of its content. */
export function PageHeading({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        {/* Wraps rather than truncates: a clipped page title has no accessible
            full-value path, and the heading is the primary orientation cue. */}
        <h1 className="text-h1 text-balance">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-body text-ink-muted">{description}</p>}
      </div>
      {/* `max-w-full`, not `shrink-0`: a row of buttons wider than a phone must
          be allowed to wrap inside its own box instead of pushing the page sideways. */}
      {actions && <div className="max-w-full">{actions}</div>}
    </div>
  );
}
