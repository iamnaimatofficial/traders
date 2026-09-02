import type { ReactNode } from 'react';
import { Store } from 'lucide-react';

/** Two-column shell shared by the sign-in and first-run setup screens. */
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
    <main className="grid min-h-screen bg-background lg:grid-cols-[minmax(0,1.05fr)_minmax(28rem,0.95fr)]">
      {/* Decorative panel — hidden below lg so small screens go straight to the form. */}
      <section aria-hidden className="relative hidden overflow-hidden bg-sidebar p-12 text-sidebar-foreground lg:flex lg:flex-col lg:justify-between">
        <div className="absolute -right-24 top-10 h-80 w-80 rounded-full border border-primary/25" />
        <div className="absolute -right-10 top-24 h-64 w-64 rounded-full border border-primary/15" />

        <div className="relative flex items-center gap-3">
          <span className="grid h-11 w-11 place-items-center rounded-lg bg-primary font-bold text-primary-foreground">NT</span>
          <div>
            <p className="font-semibold">Naimat Traders</p>
            <p className="text-xs opacity-60">Store management</p>
          </div>
        </div>

        <div className="relative max-w-lg">
          <span className="grid h-12 w-12 place-items-center rounded-lg bg-white/10">
            <Store className="h-6 w-6 text-primary" />
          </span>
          <h2 className="mt-7 text-4xl font-semibold leading-tight tracking-tight">
            Every sale, stock move and balance — fully accounted for.
          </h2>
          <p className="mt-5 max-w-md text-base leading-7 opacity-70">
            One reliable workspace for invoices, inventory, customers, suppliers, payments and reports.
          </p>
        </div>

        <p className="relative text-xs opacity-40">Built for dependable day-to-day operations.</p>
      </section>

      <section className="grid place-items-center px-5 py-10">
        <div className="w-full max-w-md">
          <span className="mb-8 grid h-11 w-11 place-items-center rounded-lg bg-sidebar font-bold text-primary lg:hidden">
            NT
          </span>
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">{subtitle}</p>
          {children}
          {footer && <div className="mt-6 text-center text-xs text-muted-foreground">{footer}</div>}
        </div>
      </section>
    </main>
  );
}
