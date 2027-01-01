import { useCallback, useEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ChevronRight, Menu, Plus, Search } from 'lucide-react';
import { cn } from '@/lib/cn';
import { APP_NAME, APP_SHORT_NAME } from '@/lib/brand';
import { initialsOf } from '@/lib/brand-config';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { useRecoveryAttention } from '@/features/recovery/recovery-attention';
import { CashCounter } from '@/features/cash-count/cash-counter';
import { usePendingBookings } from '@/features/bookings/use-pending-bookings';
import { PERMISSIONS } from '@/features/auth/permissions';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { useSession } from '@/features/auth/session';
import { OfflineSync } from '@/features/offline/offline-sync';
import { ConnectionBanner, OutboxButton } from '@/features/offline/outbox-panel';
import { CommandPalette } from './command-palette';
import { NAV_GROUPS, canOpen, crumbsFor } from './nav-model';
import type { NavItem } from './nav-model';
import { Sidebar } from './sidebar';
import type { BadgeCounts } from './sidebar';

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

const FOLDED_PREFERENCE = 'nt.sidebar.folded';

/** Which groups this computer last had folded. Anything unreadable means none. */
function readFoldedGroups(): string[] {
  try {
    const stored: unknown = JSON.parse(window.localStorage.getItem(FOLDED_PREFERENCE) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

function writeFoldedGroups(ids: string[]): void {
  try {
    window.localStorage.setItem(FOLDED_PREFERENCE, JSON.stringify(ids));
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
  const [folded, setFolded] = useState(readFoldedGroups);

  const toggleRail = useCallback(() => {
    setCollapsed((current) => {
      writeRailPreference(!current);
      return !current;
    });
  }, []);

  const toggleGroup = (id: string) => {
    const next = folded.includes(id) ? folded.filter((entry) => entry !== id) : [...folded, id];
    writeFoldedGroups(next);
    setFolded(next);
  };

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

  // The palette and the sidebar are global affordances, so their shortcuts are
  // the listeners the shell owns. Bound to the document because it must work regardless of what
  // holds focus, and it deliberately does nothing while a text field is being
  // typed into unless the modifier is held.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setPaletteOpen((open) => !open);
      }
      if (
        (event.metaKey || event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        !event.repeat &&
        event.key.toLowerCase() === 'b'
      ) {
        event.preventDefault();
        toggleRail();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [toggleRail]);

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
  const badgeCounts: BadgeCounts = { recoveryAttention, pendingBookings };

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

  const crumbs = crumbsFor(location.pathname);

  const sidebar = (rail: boolean) => (
    <Sidebar
      rail={rail}
      shopName={shopName}
      shopMark={shopMark}
      user={user}
      canSee={canSee}
      counts={badgeCounts}
      folded={folded}
      onToggleGroup={toggleGroup}
      onToggleRail={toggleRail}
      onCloseDrawer={() => setDrawerOpen(false)}
      onSignOut={() => void handleSignOut()}
    />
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
        {sidebar(collapsed)}
      </aside>

      <NavDrawer open={drawerOpen} onClose={() => setDrawerOpen(false)} onNavigate={dismissDrawerOnNavigate}>
        {sidebar(false)}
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
      {/* One delegated handler: any link activated inside the drawer closes it.
          Links only, so folding a group leaves the drawer where it is. */}
      {open && (
        <div
          className="contents"
          onClick={(event) => {
            if ((event.target as Element).closest('a')) onNavigate();
          }}
        >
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
