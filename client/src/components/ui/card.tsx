import type { HTMLAttributes, ReactNode } from 'react';
import { cn } from '@/lib/cn';

/**
 * `data-slot` marks the structure without styling it.
 *
 * Tests need to ask "is this control inside a card, or above the whole band of
 * them?" — a real question, because a filter that scopes every chart must not
 * look like it belongs to one. Asking it through the class list would couple
 * the test to `rounded-lg`; asking it through a named attribute says what is
 * meant and survives restyling.
 */
export function Card({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      data-slot="card"
      className={cn('rounded-panel border border-line bg-surface text-ink shadow-panel', className)}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  description,
  actions,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex flex-wrap items-start justify-between gap-4 border-b border-line-subtle px-5 py-4', className)}>
      <div className="min-w-0">
        <h2 className="text-[0.9375rem] font-bold tracking-tight">{title}</h2>
        {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
      </div>
      {actions && <div className="shrink-0">{actions}</div>}
    </div>
  );
}

export function CardBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('p-5', className)} {...props} />;
}

type BadgeTone = 'neutral' | 'success' | 'warning' | 'danger' | 'accent' | 'info';

/** Each tone is a status triple's tint and ink, both contrast-checked as a pair. */
const TONES: Record<BadgeTone, string> = {
  neutral: 'bg-surface-sunken text-ink-muted',
  success: 'bg-success-surface text-success',
  warning: 'bg-warning-surface text-warning',
  danger: 'bg-danger-surface text-danger',
  accent: 'bg-accent-surface text-accent',
  info: 'bg-info-surface text-info',
};

export function Badge({ children, tone = 'neutral' }: { children: ReactNode; tone?: BadgeTone }) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold',
        TONES[tone],
      )}
    >
      {/* The dot repeats the tone; the word is what carries the meaning. */}
      <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" />
      {children}
    </span>
  );
}
