import { cn } from '@/lib/cn';

/**
 * Button styling, separated from the components that use it.
 *
 * `Button` and `ButtonLink` render different elements but must be visually
 * identical, so the class string lives here rather than in either of them. It is
 * its own module because a file that exports both components and plain values
 * breaks React Fast Refresh.
 */

export type ButtonVariant = 'primary' | 'secondary' | 'destructive' | 'ghost';
export type ButtonSize = 'sm' | 'md';

const VARIANTS: Record<ButtonVariant, string> = {
  // Hover goes lighter and press goes darker. The previous `brightness-105` on
  // an 11%-lightness navy was imperceptible — there is no headroom to brighten a
  // colour that dark — so both states are now real token steps.
  primary: 'bg-brand text-brand-ink hover:bg-brand-hover active:bg-brand-active',
  secondary: 'border border-input bg-surface text-ink hover:bg-surface-sunken',
  destructive: 'bg-danger text-white hover:bg-danger-solid',
  ghost: 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
};

const SIZES: Record<ButtonSize, string> = {
  sm: 'h-9 gap-1.5 px-3 text-xs',
  md: 'h-11 gap-2 px-4 text-sm',
};

const BASE =
  'inline-flex items-center justify-center whitespace-nowrap rounded-md font-semibold transition ' +
  'disabled:pointer-events-none disabled:opacity-50';

/**
 * The class string for a button, without the element.
 *
 * Four places in the app had each hand-copied a 140-character approximation of
 * `variant="secondary" size="sm"` onto an anchor, and they had begun to drift.
 */
export function buttonVariants({
  variant = 'primary',
  size = 'md',
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; className?: string } = {}): string {
  return cn(BASE, VARIANTS[variant], SIZES[size], className);
}
