import { cn } from '@/lib/cn';

/**
 * Button styling, separated from the components that use it.
 *
 * `Button` and `ButtonLink` render different elements but must be visually
 * identical, so the class string lives here rather than in either of them. It is
 * its own module because a file that exports both components and plain values
 * breaks React Fast Refresh.
 */

export type ButtonVariant = 'primary' | 'secondary' | 'destructive' | 'ghost' | 'success' | 'info' | 'danger-soft';
export type ButtonSize = 'sm' | 'md';

const VARIANTS: Record<ButtonVariant, string> = {
  // Hover goes lighter and press goes darker. The previous `brightness-105` on
  // an 11%-lightness navy was imperceptible — there is no headroom to brighten a
  // colour that dark — so both states are now real token steps.
  // A lit gradient and a short drop, so the main action reads as something to
  // press. In dark the brand is emerald, so the same classes give an emerald button.
  primary:
    'bg-gradient-to-b from-brand-hover to-brand text-brand-ink shadow-button hover:from-brand hover:to-brand active:to-brand-active',
  secondary: 'border border-line bg-surface text-ink shadow-xs hover:bg-surface-sunken',
  destructive: 'bg-danger text-white hover:bg-danger-solid',
  ghost: 'text-ink-muted hover:bg-surface-sunken hover:text-ink',
  // Row actions, told apart by colour as well as by word: green makes a sale,
  // indigo only looks, red takes something away. The two tints stay quieter than
  // the green, so a list of them still has one thing to press first.
  success: 'bg-accent text-accent-ink shadow-xs hover:bg-accent-hover active:bg-accent-active',
  info: 'border border-info-line bg-info-surface text-info hover:border-info-solid',
  'danger-soft': 'border border-danger-line bg-danger-surface text-danger hover:border-danger-solid',
};

/**
 * 36px is below the usual 44px touch guidance, and the small size is what row
 * actions and toolbars use — controls that sit close together and are tapped.
 * It grows on a phone and returns to the dense desktop height from `sm` up.
 */
const SIZES: Record<ButtonSize, string> = {
  sm: 'h-10 gap-1.5 px-3 text-xs sm:h-9',
  md: 'h-11 gap-2 px-4 text-sm',
};

const BASE =
  'inline-flex items-center justify-center whitespace-nowrap rounded-control font-semibold transition ' +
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
