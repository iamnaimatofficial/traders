import type { ReactNode } from 'react';
import { AlertCircle, CheckCircle2, Info, TriangleAlert } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * Inline message attached to a specific place in a form or panel.
 *
 * This replaces four hand-rolled pills that each re-declared their own tint at
 * a slightly different alpha. Tints are now real tokens (`bg-*-surface`) rather
 * than an opacity of the text colour, so a status reads the same everywhere and
 * its contrast is a measured value rather than a composite.
 *
 * Wording note for callers: keep an entire sentence inside one Callout rather
 * than splitting it across `title` and `children`. Several screens assert on a
 * whole sentence, and text queries match per element.
 */

export type CalloutTone = 'info' | 'success' | 'warning' | 'danger';

const TONES: Record<CalloutTone, { className: string; icon: LucideIcon }> = {
  info: { className: 'bg-info-surface text-info', icon: Info },
  success: { className: 'bg-success-surface text-success', icon: CheckCircle2 },
  warning: { className: 'bg-warning-surface text-warning', icon: TriangleAlert },
  danger: { className: 'bg-danger-surface text-danger', icon: AlertCircle },
};

const SIZES = {
  sm: 'gap-2 rounded-md px-3 py-2 text-caption font-medium',
  md: 'gap-2.5 rounded-md px-4 py-3 text-body font-medium',
} as const;

export interface CalloutProps {
  tone: CalloutTone;
  /** `sm` matches the inline pills; `md` is a block banner. */
  size?: keyof typeof SIZES;
  /** Pass `false` for a text-only message. */
  icon?: LucideIcon | false;
  /**
   * `alert` interrupts a screen reader — correct for a validation failure the
   * user must act on. `status` is polite, for advisory information.
   */
  role?: 'alert' | 'status';
  children: ReactNode;
  className?: string;
}

export function Callout({ tone, size = 'sm', icon, role, children, className }: CalloutProps) {
  const Icon = icon === false ? null : (icon ?? TONES[tone].icon);

  return (
    <p role={role} className={cn('flex items-start', SIZES[size], TONES[tone].className, className)}>
      {Icon && <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0" />}
      <span className="min-w-0">{children}</span>
    </p>
  );
}
