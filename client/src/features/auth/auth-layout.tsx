import type { ReactNode } from 'react';
import { Store } from 'lucide-react';

/**
 * Shell shared by the sign-in and first-run setup screens.
 *
 * A single centred card rather than the previous two-column split. The split put
 * the form in the right-hand column, so it was centred within its column but sat
 * off-centre on the screen — and its decorative half carried three invisible
 * elements: a navy brand tile on a navy panel, a navy icon on the same panel,
 * and a navy-on-navy mark on small screens. Everything here now draws from the
 * token set, so its contrast is a measured value rather than a composite of
 * `opacity` over an unknown background.
 */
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
  return (
    <main className="relative grid min-h-dvh place-items-center overflow-hidden bg-canvas px-4 py-10">
      {/* Two very faint rings, well behind the card. Decorative only, so they are
          hidden from assistive technology and carry no information. */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-40 left-1/2 h-[32rem] w-[32rem] -translate-x-1/2 rounded-full border border-line"
      />
      <div
        aria-hidden
        className="pointer-events-none absolute -bottom-56 left-1/2 h-[40rem] w-[40rem] -translate-x-1/2 rounded-full border border-line-subtle"
      />

      <div className="relative w-full max-w-md">
        <div className="mb-8 flex flex-col items-center text-center">
          <span className="grid h-12 w-12 place-items-center rounded-xl bg-brand text-brand-ink">
            <Store aria-hidden className="h-6 w-6" />
          </span>
          <p className="mt-4 text-body font-semibold tracking-tight text-ink">Naimat Traders</p>
          <p className="text-caption text-ink-subtle">Store management</p>
        </div>

        <div className="rounded-xl border border-line bg-surface p-6 shadow-lg sm:p-8">
          <h1 className="text-h1 text-balance">{title}</h1>
          <p className="mt-2 text-body text-ink-muted">{subtitle}</p>
          {children}
        </div>

        {footer && <div className="mt-6 text-center text-caption text-ink-muted">{footer}</div>}
      </div>
    </main>
  );
}
