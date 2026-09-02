import { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  BarChart3,
  Boxes,
  CircleDollarSign,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  ReceiptText,
  Settings,
  Truck,
  Users,
  X,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { initials } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import type { UserRole } from '@/features/auth/auth.api';

/**
 * Authenticated application shell: sidebar navigation, header and content area.
 *
 * `available: false` marks destinations whose backend arrives in a later phase.
 * They are listed but not clickable rather than linking to an empty screen —
 * the plan forbids exposing actions with no implemented behaviour.
 */
interface NavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  roles?: UserRole[];
  available: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, available: true },
  { to: '/sales-invoices', label: 'Sales invoices', icon: ReceiptText, available: false },
  { to: '/customers', label: 'Customers', icon: Users, available: false },
  { to: '/products', label: 'Products', icon: Package, available: false },
  { to: '/stock', label: 'Stock', icon: Boxes, available: false },
  { to: '/suppliers', label: 'Suppliers', icon: Truck, available: false },
  { to: '/payments', label: 'Payments & credits', icon: CircleDollarSign, available: false },
  { to: '/reports', label: 'Reports', icon: BarChart3, roles: ['ADMIN'], available: false },
  { to: '/settings', label: 'Settings', icon: Settings, roles: ['ADMIN'], available: true },
];

export function AppShell() {
  const { user, hasRole, signOut } = useSession();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  // Navigating on a small screen should dismiss the drawer.
  useEffect(() => setMobileNavOpen(false), [location.pathname]);

  if (!user) return null;

  const items = NAV_ITEMS.filter((item) => !item.roles || hasRole(...item.roles));

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="flex h-20 shrink-0 items-center justify-between px-5">
        <NavLink to="/" className="flex items-center gap-3">
          <span className="grid h-10 w-10 place-items-center rounded-lg bg-primary font-bold text-primary-foreground">NT</span>
          <span>
            <span className="block font-semibold tracking-tight">Naimat Traders</span>
            <span className="block text-xs opacity-55">Store management</span>
          </span>
        </NavLink>
        <button
          type="button"
          onClick={() => setMobileNavOpen(false)}
          className="opacity-60 hover:opacity-100 lg:hidden"
          aria-label="Close navigation"
        >
          <X aria-hidden className="h-5 w-5" />
        </button>
      </div>

      <nav aria-label="Primary" className="flex-1 space-y-1 overflow-y-auto px-4 pb-4">
        {items.map(({ to, label, icon: Icon, available }) =>
          available ? (
            <NavLink
              key={to}
              to={to}
              end={to === '/'}
              className={({ isActive }) =>
                cn(
                  'flex items-center gap-3 rounded-md px-3.5 py-2.5 text-sm font-medium transition',
                  isActive ? 'bg-white/15' : 'opacity-65 hover:bg-white/10 hover:opacity-100',
                )
              }
            >
              <Icon aria-hidden className="h-[18px] w-[18px]" />
              {label}
            </NavLink>
          ) : (
            <span
              key={to}
              aria-disabled
              title="Available in a later release"
              className="flex cursor-not-allowed items-center gap-3 rounded-md px-3.5 py-2.5 text-sm font-medium opacity-35"
            >
              <Icon aria-hidden className="h-[18px] w-[18px]" />
              {label}
              <span className="ml-auto text-[10px] font-semibold uppercase tracking-wider">Soon</span>
            </span>
          ),
        )}
      </nav>

      <div className="m-4 mt-0 shrink-0 rounded-lg border border-white/10 bg-white/5 p-3.5">
        <div className="flex items-center gap-3">
          <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/15 text-sm font-bold">
            {initials(user.name)}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{user.name}</span>
            <span className="block text-xs opacity-55">{user.role === 'ADMIN' ? 'Administrator' : 'Staff'}</span>
          </span>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="opacity-55 transition hover:opacity-100"
            aria-label="Sign out"
          >
            <LogOut aria-hidden className="h-4 w-4" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-background">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 bg-sidebar text-sidebar-foreground lg:block">{sidebar}</aside>

      {mobileNavOpen && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <button
            type="button"
            className="absolute inset-0 bg-foreground/40"
            onClick={() => setMobileNavOpen(false)}
            aria-label="Close navigation overlay"
          />
          <aside className="absolute inset-y-0 left-0 w-72 animate-fade-in bg-sidebar text-sidebar-foreground">{sidebar}</aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex min-h-20 items-center gap-3 border-b border-border bg-background/90 px-4 py-4 backdrop-blur md:px-8">
          <button
            type="button"
            onClick={() => setMobileNavOpen(true)}
            className="grid h-10 w-10 shrink-0 place-items-center rounded-md border border-input bg-card lg:hidden"
            aria-label="Open navigation"
          >
            <Menu aria-hidden className="h-5 w-5" />
          </button>
          <span className="text-sm font-semibold tracking-tight lg:hidden">Naimat Traders</span>
        </header>

        <main className="mx-auto max-w-[1480px] px-4 py-6 md:px-8 md:py-8">
          <Outlet />
        </main>
      </div>
    </div>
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
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
      <div className="min-w-0">
        <h1 className="truncate text-2xl font-semibold tracking-tight">{title}</h1>
        {description && <p className="mt-1 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </div>
  );
}
