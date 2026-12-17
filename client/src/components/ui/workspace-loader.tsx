import type { ReactNode } from 'react';
import { APP_SHORT_NAME } from '@/lib/brand';

/**
 * Full-viewport shell for the two moments before the app has anything else to
 * show: establishing the session, and losing the connection while doing so.
 * Centralised so both states — the loader below and an `ErrorState` — sit in
 * the same frame instead of one being a bare spinner and the other a full
 * page.
 */
export function WorkspaceScreen({ children }: { children: ReactNode }) {
  return <div className="grid grid-cols-1 min-h-screen place-items-center bg-canvas px-6">{children}</div>;
}

/**
 * The branded loading state shown while the session is being established.
 *
 * Replaces a bare spinner with the same brand mark the signed-in shell uses
 * (see `app-shell.tsx`'s sidebar header), so the very first thing a user sees
 * already looks like this product rather than a generic "loading" screen —
 * and so there is no jarring swap once the real shell mounts a moment later.
 *
 * The announcement is exactly one `role="status"` element wrapping only the
 * label text; the mark and the progress bar are decorative and sit outside
 * it, matching `LoadingState`'s convention elsewhere in the app.
 */
export function WorkspaceLoader({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex flex-col items-center gap-6">
      <div aria-hidden className="relative grid grid-cols-1 h-16 w-16 place-items-center">
        <span className="absolute inset-0 rounded-2xl bg-brand/15 animate-workspace-pulse" />
        <span className="relative grid grid-cols-1 h-14 w-14 place-items-center rounded-2xl bg-brand text-lg font-bold text-brand-ink shadow-lg">
          {APP_SHORT_NAME}
        </span>
      </div>

      <div className="flex flex-col items-center gap-3">
        <span aria-hidden className="h-1 w-36 overflow-hidden rounded-full bg-surface-sunken">
          <span className="block h-full w-1/3 rounded-full bg-brand animate-workspace-bar" />
        </span>
        <p role="status" aria-live="polite" className="text-body-sm font-medium text-ink-muted">
          {label}
        </p>
      </div>
    </div>
  );
}
