import type { HTMLAttributes, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { IconChip } from './icon-chip';
import type { IconTint } from './icon-chip';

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

/**
 * A card's title row.
 *
 * `icon` puts a tinted chip before the title, coloured by what the card looks
 * after. `meta` is quiet context that sits before the actions, such as a count
 * ("4 categories") or who is signed in.
 */
export function CardHeader({
  title,
  description,
  actions,
  icon,
  tint = 'indigo',
  meta,
  className,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
  icon?: LucideIcon;
  tint?: IconTint;
  meta?: ReactNode;
  className?: string;
}) {
  const heading = (
    <div className="min-w-0 flex-1">
      <h2 className="text-[0.9375rem] font-bold tracking-tight">{title}</h2>
      {description && <p className="mt-0.5 text-sm text-ink-muted">{description}</p>}
    </div>
  );

  // One row from `sm` up, with the description wrapping beside the actions
  // rather than pushing them onto a line of their own; stacked on a phone.
  return (
    <div
      className={cn(
        'flex flex-wrap items-start justify-between gap-4 border-b border-line-subtle px-5 py-4 sm:flex-nowrap',
        className,
      )}
    >
      {icon ? (
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <IconChip icon={icon} tint={tint} />
          {heading}
        </div>
      ) : (
        heading
      )}
      {(meta || actions) && (
        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          {meta}
          {actions}
        </div>
      )}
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
