import type { ReactNode } from 'react';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { APP_NAME, APP_SHORT_NAME, APP_TAGLINE } from '@/lib/brand';
import { BrandMark } from './brand-mark';
import { MiniSlip, SalesSlip } from './sales-slip';

/**
 * Below `lg` the theme control sits on the navy header, so it takes the
 * sidebar's colours there. From `lg` it sits on the form's own surface and
 * keeps its usual look. The toggle owns its colours, so the override reaches
 * its buttons from outside rather than adding a prop for one screen.
 */
const TOGGLE_ON_NAVY = [
  'max-lg:border-sidebar-line max-lg:bg-sidebar-surface/50',
  'max-lg:[&_button]:text-sidebar-ink-muted',
  'max-lg:[&_button:hover]:bg-sidebar-line/60 max-lg:[&_button:hover]:text-sidebar-ink',
  'max-lg:[&_button[aria-checked=true]]:bg-sidebar-line max-lg:[&_button[aria-checked=true]]:text-sidebar-ink',
  'max-lg:[&_button[aria-checked=true]]:shadow-none',
].join(' ');

/**
 * Shell shared by the sign-in and first-run setup screens.
 *
 * Two halves from `lg` up. The left is the sidebar's navy: the shop's mark and
 * name, and a sales slip carrying that name, so the screen says "this is where
 * you bill" before a word is read. The right is only the form. On a phone the
 * left half becomes a header, the slip peeks out from under it, and the form
 * rides up over it on a rounded sheet: one set of fields at every size.
 *
 * Nothing here is a slogan or a feature list. Whoever lands here has come to
 * sign in, and the slip is a picture, hidden from assistive technology.
 *
 * The shop's name, short name and tagline come from the build's environment
 * (`lib/brand.ts`): nobody is signed in here, so the Business name in Settings
 * cannot be read. The navy panel uses the sidebar's tokens, never `--brand`,
 * which turns emerald in dark.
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
    <main className="relative flex min-h-screen flex-col bg-surface lg:grid lg:grid-cols-2">
      {/* The one control outside the form: it changes the page the user is
          looking at, not the credentials they are entering. */}
      <ThemeToggle
        className={`absolute right-5 top-[2.125rem] z-30 lg:right-8 lg:top-7 ${TOGGLE_ON_NAVY}`}
      />

      <div className="auth-brand relative h-[15.75rem] shrink-0 overflow-hidden text-sidebar-ink lg:sticky lg:top-0 lg:h-screen">
        <div className="relative flex items-center gap-3.5 px-[1.625rem] pr-28 pt-[2.125rem] lg:absolute lg:inset-x-14 lg:top-[3.25rem] lg:p-0">
          <BrandMark mark={APP_SHORT_NAME} size="md" />
          <span className="min-w-0">
            <span className="line-clamp-2 block text-[1.0625rem] font-semibold leading-tight tracking-tight">
              {APP_NAME}
            </span>
            <span className="mt-0.5 block text-caption text-sidebar-ink-muted">{APP_TAGLINE}</span>
          </span>
        </div>

        <div className="absolute inset-x-0 bottom-0 top-28 hidden items-center justify-center lg:flex">
          <SalesSlip name={APP_NAME} mark={APP_SHORT_NAME} />
        </div>
        <MiniSlip name={APP_NAME} mark={APP_SHORT_NAME} />
      </div>

      <div className="relative -mt-7 flex flex-1 flex-col rounded-t-[1.625rem] bg-surface px-[1.625rem] pb-6 pt-[1.875rem] lg:mt-0 lg:min-h-screen lg:rounded-none lg:border-l lg:border-line lg:px-8 lg:py-0">
        <div className="flex-1 lg:grid lg:place-items-center lg:py-20">
          <div className="w-full lg:max-w-[23.75rem]">
            <h1 className="text-h1 text-balance lg:text-[1.875rem] lg:leading-[2.125rem]">{title}</h1>
            <p className="mt-2 text-body text-ink-muted">{subtitle}</p>
            {children}
          </div>
        </div>

        {footer && (
          <div className="mt-6 text-caption text-ink-muted lg:mx-auto lg:mt-0 lg:w-full lg:max-w-[23.75rem] lg:pb-9">
            {footer}
          </div>
        )}
      </div>
    </main>
  );
}
