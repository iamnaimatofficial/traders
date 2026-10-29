import { useEffect } from 'react';
import { AlertCircle, CheckCircle2, CloudOff, Info, X } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { clearToasts, dismissToast, useToasts } from '@/lib/toast';
import type { ToastTone } from '@/lib/toast';

const TONES: Record<ToastTone, { icon: LucideIcon; className: string }> = {
  success: { icon: CheckCircle2, className: 'text-success' },
  info: { icon: Info, className: 'text-info' },
  warning: { icon: AlertCircle, className: 'text-warning' },
  danger: { icon: AlertCircle, className: 'text-danger' },
  offline: { icon: CloudOff, className: 'text-warning' },
};

/**
 * Bottom-right on a desktop, full width at the bottom of a phone — above the
 * sale screen's sticky total bar, which a toast must never hide.
 *
 * The region is a polite live region: a screen reader announces each toast as
 * it arrives without interrupting what it is reading.
 */
export function Toaster() {
  const toasts = useToasts();

  // A toast left behind by a test or a hot reload must not keep its timer alive.
  useEffect(() => () => clearToasts(), []);

  return (
    <div
      role="region"
      aria-label="Notifications"
      className="pointer-events-none fixed inset-x-0 bottom-20 z-toast flex flex-col items-center gap-2 px-4 sm:bottom-6 sm:left-auto sm:right-6 sm:items-end sm:px-0 lg:bottom-6"
    >
      <ol aria-live="polite" className="flex w-full flex-col gap-2 sm:w-96">
        {toasts.map((item) => {
          const { icon: Icon, className } = TONES[item.tone];
          return (
            <li
              key={item.id}
              role="status"
              className="pointer-events-auto flex animate-scale-in items-start gap-3 rounded-lg border border-line bg-surface p-3.5 shadow-lg"
            >
              <Icon aria-hidden className={cn('mt-0.5 h-5 w-5 shrink-0', className)} />
              <div className="min-w-0 flex-1">
                <p className="text-body-sm font-semibold text-ink">{item.title}</p>
                {item.description && <p className="mt-0.5 text-body-sm text-ink-muted">{item.description}</p>}
                {item.action && (
                  <button
                    type="button"
                    onClick={() => {
                      item.action?.onClick();
                      dismissToast(item.id);
                    }}
                    className="mt-2 rounded text-body-sm font-semibold text-brand underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                  >
                    {item.action.label}
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismissToast(item.id)}
                className="shrink-0 rounded p-0.5 text-ink-subtle transition hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                aria-label="Dismiss notification"
              >
                <X aria-hidden className="h-4 w-4" />
              </button>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
