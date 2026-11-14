import type { ReactNode } from 'react';
import { Store } from 'lucide-react';
import { ThemeToggle } from '@/components/ui/theme-toggle';

/**
 * Shell shared by the sign-in and first-run setup screens.
 *
 * One plain column: the shop's name, the form, and nothing else. Whoever lands
 * here has come to sign in, so there is no slogan or feature list to read past,
 * and the form sits where the eye lands at every screen size — the same layout
 * on a phone as on the counter's monitor, so there is one thing to learn.
 *
 * The mark uses the brand pair (`bg-brand` on `text-brand-ink`), contrast-checked
 * in both themes, so it holds on the canvas whether the page is light or dark.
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
    <main className="flex min-h-screen flex-col bg-canvas px-5 py-6 sm:px-8">
      {/* The one control outside the form: it changes the page the user is
          looking at, not the credentials they are entering. */}
      <div className="flex justify-end">
        <ThemeToggle />
      </div>

      <div className="flex flex-1 items-center justify-center py-10">
        <div className="w-full max-w-md">
          <div className="mb-6 flex items-center gap-3">
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-brand text-brand-ink">
              <Store aria-hidden className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block text-body font-semibold text-ink">Naimat Traders</span>
              <span className="block text-caption text-ink-muted">Store management</span>
            </span>
          </div>

          <div className="rounded-lg border border-line bg-surface p-6 sm:p-8">
            <h1 className="text-h1 text-balance">{title}</h1>
            <p className="mt-2 text-body text-ink-muted">{subtitle}</p>
            {children}
          </div>

          {footer && <div className="mt-6 text-caption text-ink-muted">{footer}</div>}
        </div>
      </div>
    </main>
  );
}
