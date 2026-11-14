import { clsx, type ClassValue } from 'clsx';
import { extendTailwindMerge } from 'tailwind-merge';

/**
 * The names in `theme.extend.fontSize` (tailwind.config.ts).
 *
 * tailwind-merge knows only Tailwind's stock sizes and takes any other `text-*`
 * for a colour. Without this list a size and a colour in one call —
 * `text-h1 text-ink` — are treated as two colours and the size is dropped.
 * `cn.test.ts` reads the config and fails if the two fall out of step.
 */
const FONT_SIZES = ['display', 'h1', 'h2', 'h3', 'body', 'body-sm', 'caption', 'overline'];

const twMerge = extendTailwindMerge({
  extend: { classGroups: { 'font-size': [{ text: FONT_SIZES }] } },
});

/**
 * Merges Tailwind classes so a caller's className always wins over a
 * component's defaults (`twMerge` resolves conflicting utilities).
 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}
