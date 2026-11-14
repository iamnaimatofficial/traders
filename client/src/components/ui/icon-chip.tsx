import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';

/**
 * The colour an icon chip takes from what it stands for.
 *
 * Indigo, emerald, amber and rose are the figure meanings: neutral, money in,
 * things to check, losses. Violet marks people, and navy the signed-in person's
 * own things. Each is a palette pair of tint and ink, so it holds its contrast
 * in both themes; navy is the sidebar's own, which stays navy in the dark theme.
 */
export type IconTint = 'indigo' | 'emerald' | 'amber' | 'rose' | 'violet' | 'navy';

const TINTS: Record<IconTint, string> = {
  indigo: 'bg-info-surface text-info',
  emerald: 'bg-success-surface text-success',
  amber: 'bg-warning-surface text-warning',
  rose: 'bg-danger-surface text-danger',
  violet: 'bg-avatar-violet-surface text-avatar-violet',
  navy: 'bg-gradient-to-br from-sidebar-surface-top to-sidebar-surface-bottom text-sidebar-ink',
};

const SIZES = {
  sm: { chip: 'h-7 w-7', icon: 'h-[0.9375rem] w-[0.9375rem]' },
  md: { chip: 'h-[2.125rem] w-[2.125rem]', icon: 'h-[1.125rem] w-[1.125rem]' },
} as const;

/** A tinted square holding an icon. Decorative: the label written beside it carries the meaning. */
export function IconChip({
  icon: Icon,
  tint,
  size = 'md',
  className,
}: {
  icon: LucideIcon;
  tint: IconTint;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cn('grid shrink-0 place-items-center rounded-control', SIZES[size].chip, TINTS[tint], className)}
    >
      <Icon className={SIZES[size].icon} strokeWidth={1.9} />
    </span>
  );
}
