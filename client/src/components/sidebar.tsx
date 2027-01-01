import { useEffect, useId, useRef, useState } from 'react';
import type { FocusEvent, MouseEvent, ReactNode } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ChevronDown, LogOut, PanelLeftClose, PanelLeftOpen, X } from 'lucide-react';
import { cn } from '@/lib/cn';
import { PersonAvatar } from '@/components/ui/person-avatar';
import type { AuthenticatedUser } from '@/features/auth/auth.api';
import { NAV_GROUPS, isAt } from './nav-model';
import type { NavGroup, NavItem } from './nav-model';

/** What a sidebar count is a count of, read after the number by a screen reader. */
const BADGE_LABELS: Record<NonNullable<NavItem['badge']>, string> = {
  recoveryAttention: 'customers need a visit',
  pendingBookings: 'orders waiting',
};

export type BadgeCounts = Record<NonNullable<NavItem['badge']>, number | undefined>;

interface SidebarProps {
  /** Icons only. Never in the drawer, where there is room for the names. */
  rail: boolean;
  shopName: string;
  shopMark: string;
  user: AuthenticatedUser;
  canSee: (item: NavItem) => boolean;
  counts: BadgeCounts;
  folded: readonly string[];
  onToggleGroup: (id: string) => void;
  onToggleRail: () => void;
  onCloseDrawer: () => void;
  onSignOut: () => void;
}

/** The name of a rail icon, beside it while it is pointed at or focused. */
interface Tip {
  label: string;
  detail?: string;
  left: number;
  top: number;
}

/** `waiting` is undefined for a page with nothing to count, and for a count of none. */
const waitingAt = (item: NavItem, counts: BadgeCounts): { count: number; what: string } | undefined => {
  const count = item.badge ? counts[item.badge] : undefined;
  return item.badge && count ? { count, what: `${count} ${BADGE_LABELS[item.badge]}` } : undefined;
};

/**
 * The sidebar: the shop, the screens by group, and the person signed in.
 *
 * Drawn twice by the shell, as the fixed column on a wide window and inside the
 * drawer on a narrow one. Which groups are folded belongs to the shell so both agree.
 */
export function Sidebar({
  rail,
  shopName,
  shopMark,
  user,
  canSee,
  counts,
  folded,
  onToggleGroup,
  onToggleRail,
  onCloseDrawer,
  onSignOut,
}: SidebarProps) {
  const { pathname } = useLocation();
  // The drawer is a second copy on the page, so no id here may be a fixed string.
  const id = useId();
  const [tip, setTip] = useState<Tip | null>(null);
  const { scroller, content, moreBelow, onScroll } = useMoreBelow();

  const visibleGroups = NAV_GROUPS.map((group) => ({ ...group, items: group.items.filter(canSee) })).filter(
    (group) => group.items.length > 0,
  );
  const scrollingGroups = visibleGroups.filter((group) => !group.pinned);
  const pinnedGroups = visibleGroups.filter((group) => group.pinned);

  /** Spread on whatever the rail shows as an icon alone. */
  const named = (label: string, detail?: string) => {
    const hide = () => setTip(null);
    // Still cleared once the names are back: Ctrl+B can open the sidebar under the pointer.
    if (!rail) return { onMouseLeave: hide, onBlur: hide };
    const show = (event: MouseEvent<HTMLElement> | FocusEvent<HTMLElement>) => {
      const box = event.currentTarget.getBoundingClientRect();
      setTip({ label, detail, left: box.right + 12, top: box.top + box.height / 2 });
    };
    return { onMouseEnter: show, onMouseLeave: hide, onFocus: show, onBlur: hide, onClick: hide };
  };

  useEffect(() => {
    if (!tip) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setTip(null);
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [tip]);

  const rows = (items: NavItem[]) =>
    items.map((item) => (
      <li key={item.to} {...named(item.label, waitingAt(item, counts)?.what)}>
        <NavRow item={item} rail={rail} waiting={waitingAt(item, counts)} />
      </li>
    ));

  const group = (entry: NavGroup) => {
    const headingId = `${id}-${entry.id}`;
    if (!entry.label) return <ul className={LIST}>{rows(entry.items)}</ul>;

    // No headings on the rail, so nothing there to unfold: every screen is listed.
    if (rail) {
      return (
        <>
          <hr className="mx-2 my-2 border-sidebar-line" />
          <ul aria-label={entry.label} className={LIST}>
            {rows(entry.items)}
          </ul>
        </>
      );
    }

    const isFolded = folded.includes(entry.id);
    // Folding never hides where you are.
    const shown = isFolded ? entry.items.filter((item) => isAt(item, pathname)) : entry.items;
    const hidden = entry.items.filter((item) => !shown.includes(item)).flatMap((item) => waitingAt(item, counts) ?? []);

    return (
      <>
        <button
          type="button"
          onClick={() => onToggleGroup(entry.id)}
          aria-expanded={!isFolded}
          aria-controls={headingId}
          className={cn(
            'mt-2 flex h-9 w-full items-center gap-2 rounded-lg px-3 text-left text-caption font-semibold text-sidebar-ink-subtle transition hover:text-sidebar-ink lg:h-7',
            '[@media(max-height:800px)]:lg:mt-1',
          )}
        >
          <span>{entry.label}</span>
          {hidden.length > 0 && (
            <span className={cn(PILL, 'bg-sidebar-marker text-accent-solid-ink')}>
              <span aria-hidden>{hidden.reduce((total, { count }) => total + count, 0)}</span>
              <span className="sr-only">{`: ${hidden.map(({ what }) => what).join(', ')}`}</span>
            </span>
          )}
          <ChevronDown aria-hidden className={cn('ml-auto h-3.5 w-3.5 shrink-0 transition-transform', isFolded && '-rotate-90')} />
        </button>
        <ul id={headingId} aria-label={entry.label} hidden={shown.length === 0} className={LIST}>
          {rows(shown)}
        </ul>
      </>
    );
  };

  const railLabel = rail ? 'Expand navigation' : 'Collapse navigation';

  return (
    <div className="flex h-full flex-col">
      <div
        className={cn(
          'flex shrink-0 items-center',
          // The rail is too narrow for the mark and the button side by side.
          rail ? 'flex-col gap-2 px-2 py-3' : 'h-header gap-2.5 px-4',
        )}
      >
        <NavLink to="/" aria-label={rail ? shopName : undefined} className="flex min-w-0 items-center gap-2.5 rounded-control">
          {/* Navy ink, not white: the tile is emerald in both themes, where white
              measures 2.5:1. `--accent-solid-ink` exists for exactly this pairing. */}
          <span className="grid grid-cols-1 h-8 w-8 shrink-0 place-items-center rounded-lg bg-sidebar-brand text-caption font-extrabold text-accent-solid-ink">
            {shopMark}
          </span>
          {!rail && (
            <span className="line-clamp-2 min-w-0 text-body font-semibold leading-tight tracking-tight text-sidebar-ink" title={shopName}>
              {shopName}
            </span>
          )}
        </NavLink>
        <button
          type="button"
          onClick={() => {
            setTip(null);
            onToggleRail();
          }}
          aria-expanded={!rail}
          aria-controls={`${id}-nav`}
          aria-keyshortcuts="Control+B"
          aria-label={railLabel}
          title={`${railLabel} (Ctrl+B)`}
          className={cn(
            'hidden h-8 w-8 shrink-0 place-items-center rounded-lg text-sidebar-ink-subtle transition hover:bg-sidebar-hover hover:text-sidebar-ink lg:grid',
            !rail && 'ml-auto',
          )}
        >
          {rail ? <PanelLeftOpen aria-hidden className="h-4 w-4" /> : <PanelLeftClose aria-hidden className="h-4 w-4" />}
        </button>
        <button
          type="button"
          onClick={onCloseDrawer}
          className="ml-auto rounded-md p-1 text-sidebar-ink-muted transition hover:text-sidebar-ink lg:hidden"
          aria-label="Close navigation"
        >
          <X aria-hidden className="h-5 w-5" />
        </button>
      </div>

      <nav id={`${id}-nav`} aria-label="Primary" className="flex min-h-0 flex-1 flex-col">
        <div className="relative flex min-h-0 flex-1 flex-col">
          {/* `relative` keeps the screen-reader-only text of the rail inside the scroller. */}
          <div
            ref={scroller}
            data-nav-scroll
            onScroll={() => {
              setTip(null);
              onScroll();
            }}
            className={cn(
              'sidebar-scroll relative min-h-0 flex-1 overflow-y-auto px-3 py-1',
              // A scrollbar would squeeze the icons; the fade below says there is more.
              rail && '[scrollbar-width:none] [&::-webkit-scrollbar]:hidden',
            )}
          >
            <div ref={content}>
              {scrollingGroups.map((entry) => (
                <div key={entry.id}>{group(entry)}</div>
              ))}
            </div>
          </div>
          {moreBelow && (
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-sidebar-surface to-transparent"
            />
          )}
        </div>

        {/* Outside the scroller, so it is one click away however short the window. */}
        {pinnedGroups.map((entry) => (
          <ul
            key={entry.id}
            aria-label={entry.label ?? undefined}
            className="shrink-0 border-t border-sidebar-line px-3 py-2"
          >
            {rows(entry.items)}
          </ul>
        ))}
      </nav>

      <div
        className={cn(
          'flex shrink-0 items-center pb-3 pt-2',
          // With nothing pinned, this line is what parts the list from the person.
          pinnedGroups.length === 0 && 'border-t border-sidebar-line pt-3',
          rail ? 'flex-col gap-1.5 px-2' : 'gap-2.5 px-4',
        )}
      >
        <Link
          to="/profile"
          aria-label={`Your profile: ${user.name}`}
          title={rail ? undefined : 'Your profile'}
          {...named(user.name, 'Your profile')}
          className={cn(
            'flex min-w-0 items-center gap-2.5 rounded-lg transition hover:bg-sidebar-hover',
            !rail && 'flex-1',
          )}
        >
          <PersonAvatar
            name={user.name}
            picturePath={user.picturePath}
            className="h-8 w-8 bg-sidebar-active text-caption text-sidebar-ink"
          />
          {!rail && (
            <span className="min-w-0 flex-1">
              {/* `title` gives the truncated name an accessible full-value path. */}
              <span className="block truncate text-body-sm font-medium text-sidebar-ink" title={user.name}>
                {user.name}
              </span>
              {/* Whatever the business called the role, not a name compiled in here. */}
              <span className="block truncate text-caption text-sidebar-ink-subtle" title={user.role.name}>
                {user.role.name}
              </span>
            </span>
          )}
        </Link>
        <button
          type="button"
          {...named('Sign out')}
          onClick={onSignOut}
          className="grid grid-cols-1 h-8 w-8 shrink-0 place-items-center rounded-lg text-sidebar-ink-subtle transition hover:bg-sidebar-hover hover:text-sidebar-ink"
          aria-label="Sign out"
          title={rail ? undefined : 'Sign out'}
        >
          <LogOut aria-hidden className="h-4 w-4" />
        </button>
      </div>

      {rail && tip && <RailTip tip={tip} />}
    </div>
  );
}

/** Rows close up on a short window, so more of the list shows before it scrolls. */
const LIST = 'space-y-0.5 [@media(max-height:800px)]:lg:space-y-0';
const PILL = 'rounded-full px-1.5 text-[0.6875rem] font-bold leading-[1.125rem]';

/** One destination: its icon, its name and, where there is one, a count. */
function NavRow({ item, rail, waiting }: { item: NavItem; rail: boolean; waiting: { count: number; what: string } | undefined }) {
  const { to, label, icon: Icon, available } = item;
  // Taller below `lg`, where the list is in the drawer and worked with a thumb.
  const row = cn(
    'relative flex h-11 items-center gap-3 rounded-lg text-body font-medium lg:h-9 [@media(max-height:800px)]:lg:h-8',
    // Brought into view clear of the fade at the foot of the list, not under it.
    'scroll-my-10',
    rail ? 'justify-center' : 'px-3',
  );
  const name: ReactNode = <span className={rail ? 'sr-only' : 'truncate'}>{label}</span>;

  if (!available) {
    return (
      <span aria-disabled title="Available in a later release" className={cn(row, 'cursor-not-allowed text-sidebar-ink-subtle')}>
        <Icon aria-hidden className="h-[18px] w-[18px] shrink-0" />
        {name}
        {!rail && <span className="ml-auto text-caption">Soon</span>}
      </span>
    );
  }

  return (
    <NavLink
      to={to}
      end={to === '/'}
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
          {name}
          {waiting && (
            <span
              className={cn(
                rail
                  ? 'absolute right-0 top-0 min-w-[1rem] rounded-full px-1 text-center text-[0.625rem] font-bold leading-4 ring-2 ring-sidebar-surface'
                  : cn('ml-auto', PILL),
                // An emerald count would vanish on the emerald row, so there it turns round.
                isActive ? 'bg-accent-solid-ink text-sidebar-marker' : 'bg-sidebar-marker text-accent-solid-ink',
              )}
            >
              <span aria-hidden>{waiting.count}</span>
              {/* One string, so the link is read "Recovery: 3 customers need a visit". */}
              <span className="sr-only">{`: ${waiting.what}`}</span>
            </span>
          )}
        </>
      )}
    </NavLink>
  );
}

/** Seen only: the link it names already carries the same words for a screen reader. */
function RailTip({ tip }: { tip: Tip }) {
  return (
    <div
      aria-hidden
      data-testid="nav-tip"
      style={{ left: tip.left, top: tip.top }}
      className="pointer-events-none fixed z-toast flex -translate-y-1/2 items-center gap-2 whitespace-nowrap rounded-control border border-line bg-surface-raised px-2.5 py-1.5 text-body-sm font-medium text-ink shadow-xl"
    >
      <span>{tip.label}</span>
      {tip.detail && <span className="text-ink-muted">{tip.detail}</span>}
    </div>
  );
}

/** Whether a list has more under its bottom edge, kept true as it scrolls, folds or is resized. */
function useMoreBelow() {
  const scroller = useRef<HTMLDivElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const [moreBelow, setMoreBelow] = useState(false);

  const onScroll = () => {
    const box = scroller.current;
    if (box) setMoreBelow(box.scrollTop + box.clientHeight < box.scrollHeight - 4);
  };

  useEffect(() => {
    // Reports once on `observe`, so the first answer needs no call of its own.
    const observer = new ResizeObserver(onScroll);
    if (scroller.current) observer.observe(scroller.current);
    if (content.current) observer.observe(content.current);
    return () => observer.disconnect();
  }, []);

  return { scroller, content, moreBelow, onScroll };
}
