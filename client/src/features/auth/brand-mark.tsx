import { cn } from '@/lib/cn';

/**
 * The shop's emerald tile with its initials, the same mark the sidebar shows.
 *
 * Navy ink, not white: the tile is emerald in both themes, where white measures
 * 2.5:1. `--accent-solid-ink` exists for exactly this pairing.
 *
 * Decorative: the shop's name is always written out beside it, so the initials
 * would only be read twice. Up to four letters fit; the type steps down as they
 * grow so the longest still sits inside the tile.
 */

const SIZE = {
  // The lockup beside the form, and the same tile on a sales slip.
  md: { box: 'h-11 w-11 rounded-xl', text: ['text-[0.9375rem]', 'text-[0.8125rem]', 'text-[0.6875rem]'] },
  sm: { box: 'h-7 w-7 rounded-lg', text: ['text-[0.6875rem]', 'text-[0.5625rem]', 'text-[0.5rem]'] },
} as const;

export function BrandMark({ mark, size }: { mark: string; size: keyof typeof SIZE }) {
  const { box, text } = SIZE[size];
  const fit = mark.length <= 2 ? text[0] : mark.length === 3 ? text[1] : text[2];

  return (
    <span
      aria-hidden
      className={cn(
        'grid shrink-0 place-items-center bg-gradient-to-br from-sidebar-marker to-sidebar-brand font-extrabold tracking-wide text-accent-solid-ink',
        'shadow-[inset_0_1px_0_rgb(255_255_255/0.5),0_6px_14px_-4px_hsl(var(--sidebar-brand)/0.55)]',
        box,
        fit,
      )}
    >
      {mark}
    </span>
  );
}
