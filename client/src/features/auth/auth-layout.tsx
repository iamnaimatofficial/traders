import type { ReactNode } from 'react';
import { BarChart3, Boxes, ReceiptText, Route, Store } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/theme-toggle';

/**
 * Shell shared by the sign-in and first-run setup screens.
 *
 * A two-column split: the shop's identity on the left, the form on the right.
 *
 * An earlier version of this screen was a split too, and it was replaced by a
 * centred card because the decorative half carried three invisible elements —
 * a navy tile on a navy panel, a navy icon on the same panel, and a navy mark
 * on small screens. The split is back, but the cause of that is not: everything
 * on the navy panel draws from the `sidebar-*` family, which is the token set
 * built for content *on* navy and carries measured ratios for exactly this
 * ground (ink 17.5:1, muted 8.26:1, the golden brand tile 7.45:1). Nothing here
 * is a brand colour layered on itself, and nothing relies on `opacity` over an
 * unknown background to produce a readable value.
 *
 * Below `lg` the panel is dropped rather than stacked. On a phone it would be a
 * screen of scrolling before reaching the one control the user came for, so the
 * brand appears as a compact lockup above the card instead — and because the
 * two are mutually exclusive, exactly one lockup is ever in the accessibility
 * tree.
 */

/** What the system actually does. No claims that a reader could not verify by using it. */
const CAPABILITIES = [
  { Icon: ReceiptText, title: 'Sales and invoicing', body: 'Post a sale, print the invoice, record what was paid.' },
  { Icon: Boxes, title: 'Stock that reconciles', body: 'Every movement is recorded, so levels trace back to their history.' },
  { Icon: Route, title: 'Ledgers and recovery', body: 'Customer balances, supplier payables, and the collector’s round.' },
  { Icon: BarChart3, title: 'Reports you can export', body: 'Drawn from the same ledgers the screens read — never a second source.' },
] as const;

export function AuthLayout({
  title,
  subtitle,
  children,
  footer,
}: {
  title: string;
  subtitle: string;
  children: ReactNode;
  footer?: ReactNode;
}) {
  // `min-h-screen`, matching the app shell. The grid's single row is then at
  // least the viewport tall, and both columns stretch to fill it — which is what
  // keeps the navy reaching the bottom edge instead of stopping where its own
  // content happens to end.
  return (
    <main className="min-h-screen bg-canvas lg:grid lg:grid-cols-[1.1fr_1fr] xl:grid-cols-[1.2fr_1fr]">
      <BrandPanel />

      <section className="relative flex min-h-screen flex-col px-5 py-8 sm:px-8 lg:min-h-0 lg:px-10 lg:py-10">
        {/* The one control that belongs outside the card: it changes the page
            the user is looking at, not the credentials they are entering. */}
        <div className="flex justify-end">
          <ThemeToggle />
        </div>

        <div className="flex flex-1 items-center justify-center py-8">
          <div className="w-full max-w-md animate-fade-in">
            {/* The brand, for the widths where the panel is not shown. */}
            <div className="mb-8 flex flex-col items-center text-center lg:hidden">
              <span className="grid grid-cols-1 h-12 w-12 place-items-center rounded-xl bg-brand text-brand-ink">
                <Store aria-hidden className="h-6 w-6" />
              </span>
              <p className="mt-4 text-body font-semibold tracking-tight text-ink">Naimat Traders</p>
              <p className="text-caption text-ink-subtle">Store management</p>
            </div>

            <div className="animate-scale-in rounded-2xl border border-line bg-surface p-6 shadow-xl sm:p-8">
              <h1 className="text-h1 text-balance">{title}</h1>
              <p className="mt-2 text-body text-ink-muted">{subtitle}</p>
              {children}
            </div>

            {footer && <div className="mt-6 text-center text-caption text-ink-muted">{footer}</div>}
          </div>
        </div>
      </section>
    </main>
  );
}

/**
 * The navy half.
 *
 * No height of its own: as a grid item it stretches to the row, which the form
 * column has already pushed to at least the viewport. Giving it an explicit
 * height instead would make it the shorter of the two the moment a validation
 * message grew the card, and leave a band of canvas under it.
 */
function BrandPanel() {
  return (
    <aside className="relative hidden overflow-hidden bg-sidebar-surface lg:flex lg:flex-col lg:justify-between lg:p-12 xl:p-16">
      {/* Two soft washes, well behind the content. Decorative only: they carry
          no information and are hidden from assistive technology. Built from the
          sidebar tokens with alpha rather than a hard-coded colour, so they
          follow the theme instead of fighting it. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-sidebar-brand/10 blur-3xl"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-32 -left-20 h-[28rem] w-[28rem] rounded-full bg-sidebar-marker/10 blur-3xl"
      />

      <div className="relative">
        <div className="flex items-center gap-3">
          <span className="grid grid-cols-1 h-11 w-11 shrink-0 place-items-center rounded-xl bg-sidebar-brand text-accent-solid-ink">
            <Store aria-hidden className="h-6 w-6" />
          </span>
          <span className="min-w-0">
            <span className="block text-body font-semibold tracking-tight text-sidebar-ink">Naimat Traders</span>
            <span className="block text-caption text-sidebar-ink-subtle">Store management</span>
          </span>
        </div>
      </div>

      <div className="relative max-w-lg">
        <h2 className="text-balance text-4xl font-semibold leading-tight tracking-tight text-sidebar-ink xl:text-5xl">
          Run the shop from one place.
        </h2>
        <p className="mt-4 text-pretty text-body text-sidebar-ink-muted">
          The counter, the stockroom and the books, kept in step — so the figure on the screen is the figure in the
          ledger.
        </p>

        <ul className="mt-10 grid grid-cols-1 gap-6">
          {CAPABILITIES.map(({ Icon, title, body }) => (
            <li key={title} className="flex gap-4">
              <span className="mt-0.5 grid grid-cols-1 h-9 w-9 shrink-0 place-items-center rounded-lg bg-sidebar-raised text-sidebar-ink">
                <Icon aria-hidden className="h-[18px] w-[18px]" />
              </span>
              <span className="min-w-0">
                <span className="block text-body-sm font-medium text-sidebar-ink">{title}</span>
                <span className="mt-0.5 block text-caption text-sidebar-ink-muted">{body}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>

      <div className="relative border-t border-sidebar-line pt-6">
        <p className="text-caption text-sidebar-ink-subtle">
          Every figure reconciles to the transaction that produced it.
        </p>
      </div>
    </aside>
  );
}
