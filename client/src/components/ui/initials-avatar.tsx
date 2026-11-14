import { cn } from '@/lib/cn';
import { avatarTint } from '@/lib/avatar-tint';
import type { AvatarTint } from '@/lib/avatar-tint';
import { initials } from '@/lib/format';

const TINTS: Record<AvatarTint, string> = {
  indigo: 'bg-info-surface text-info',
  emerald: 'bg-success-surface text-success',
  amber: 'bg-warning-surface text-warning',
  // Violet has no status meaning, which is the point: a name is not a state.
  violet: 'bg-avatar-violet-surface text-avatar-violet',
};

/**
 * A customer's or supplier's initials on a soft tint chosen from their name.
 *
 * Decorative: the name is always written beside it, so the avatar is hidden
 * from screen readers rather than read out as two letters.
 */
export function InitialsAvatar({ name, size = 'md', className }: { name: string; size?: 'sm' | 'md'; className?: string }) {
  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center rounded-control font-bold',
        size === 'md' ? 'h-9 w-9 text-xs' : 'h-7 w-7 text-[0.6875rem]',
        TINTS[avatarTint(name)],
        className,
      )}
    >
      {initials(name)}
    </span>
  );
}
