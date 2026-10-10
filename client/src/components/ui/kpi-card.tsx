import { Children, cloneElement, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { AlertCircle, RotateCw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './button';
import { Card } from './card';
import { Skeleton } from './skeleton';

/**
 * The band of headline figures at the top of a module screen.
 *
 * `StatTile` is the dashboard's tile and stays what it is. This is the module
 * screens' own: it knows it is describing a *filtered list*, so it carries a
 * caption saying exactly what the figures cover, stays put while a new filter's
 * answer is on its way, and lays itself out for however many cards it was given.
 *
 * ---------------------------------------------------------------------------
 * DOM CONTRACT — the same one `StatTile` documents, for the same reason.
 *
 *   <Card>                    <- what `closest('div')` resolves to
 *     <span> icon </span>     <- spans only: a <div> here would become what
 *     <p> label </p>             `closest('div')` finds, and tests locate a card
 *     <p> value </p>             by its label and then read the value from it
 *     <p> detail </p>
 *
 * Nothing between the label and the card may be a <div>.
 * ---------------------------------------------------------------------------
 *
 * Loading follows the house rule from `skeleton.tsx` too: while the first answer
 * is awaited the band shows bars only, never labels. A label that appeared one
 * commit before its figure would let a test (or a fast reader) find the card and
 * read an empty value.
 */

export type KpiAccent = 'accent' | 'amber' | 'green' | 'teal' | 'violet' | 'rose' | 'neutral';
export type KpiTone = 'default' | 'success' | 'warning' | 'danger';
export type KpiSize = 'hero' | 'regular';

/**
 * Identity colours, one per card in a band so the set reads as a set.
 *
 * Named for the hue they are. `StatTile` calls the brand orange "blue" — a leftover
 * from when the accent was blue — and borrowing that name here put an orange card
 * where a blue one was meant. The real hues available are orange (`accent`), yellow
 * (`amber`, the warning ink), green, teal, violet and rose; a band should not put
 * orange beside yellow, which read as one colour used twice.
 *
 * Built from the palette's own validated pairs — each `tint-*` is contrast-checked
 * against its `-surface` in both themes — rather than from a solid fill with white
 * on it. The tints invert in dark mode (pale text on a dark surface), so a white
 * glyph on a solid chip would pass in one theme and fail in the other. The accent
 * is decorative identity, never a status: every card still carries its label and
 * its figure.
 */
const ACCENTS: Record<KpiAccent, { chip: string; wash: string; ink: string; glow: string }> = {
  accent: {
    chip: 'bg-accent-surface text-accent ring-accent/20',
    wash: 'from-accent-surface/80',
    ink: 'text-accent',
    glow: 'bg-accent',
  },
  teal: {
    chip: 'bg-tint-teal-surface text-tint-teal ring-tint-teal/20',
    wash: 'from-tint-teal-surface/80',
    ink: 'text-tint-teal',
    glow: 'bg-tint-teal',
  },
  violet: {
    chip: 'bg-tint-violet-surface text-tint-violet ring-tint-violet/20',
    wash: 'from-tint-violet-surface/80',
    ink: 'text-tint-violet',
    glow: 'bg-tint-violet',
  },
  rose: {
    chip: 'bg-tint-rose-surface text-tint-rose ring-tint-rose/20',
    wash: 'from-tint-rose-surface/80',
    ink: 'text-tint-rose',
    glow: 'bg-tint-rose',
  },
  amber: {
    chip: 'bg-tint-amber-surface text-tint-amber ring-tint-amber/20',
    wash: 'from-tint-amber-surface/80',
    ink: 'text-tint-amber',
    glow: 'bg-tint-amber',
  },
  green: {
    chip: 'bg-tint-green-surface text-tint-green ring-tint-green/20',
    wash: 'from-tint-green-surface/80',
    ink: 'text-tint-green',
    glow: 'bg-tint-green',
  },
  neutral: {
    chip: 'bg-surface-sunken text-ink-muted ring-line',
    wash: 'from-surface-sunken/70',
    ink: 'text-ink-muted',
    glow: 'bg-ink-subtle',
  },
};

/** A figure's colour, for the rare card where the number itself is a state. */
const VALUE_TONES: Record<KpiTone, string> = {
  default: 'text-ink',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
};

export interface KpiCardProps {
  label: string;
  /**
   * Already formatted by the caller — this component never touches numbers.
   * `undefined` renders a dash rather than a blank, so a figure that has not
   * arrived cannot be mistaken for a figure that is zero.
   */
  value: ReactNode;
  /** The line beneath the figure: a count, a share, an average. */
  detail?: ReactNode;
  icon: LucideIcon;
  accent?: KpiAccent;
  /** Colours the figure itself. For state ("3 over limit"), not decoration. */
  tone?: KpiTone;
  /** Set by the band, which knows how many cards share the row. */
  size?: KpiSize;
  className?: string;
}

export function KpiCard({
  label,
  value,
  detail,
  icon: Icon,
  accent = 'neutral',
  tone = 'default',
  size = 'regular',
  className,
}: KpiCardProps) {
  const palette = ACCENTS[accent];

  return (
    <Card
      className={cn(
        // `kpi-card` makes the card a size container, so the figure can be sized
        // against the card's own width rather than the viewport's.
        'kpi-card group relative grid min-w-0 grid-cols-[minmax(0,1fr)_auto] content-start gap-x-3 gap-y-1 overflow-hidden',
        'rounded-xl border-line/70 bg-gradient-to-br via-surface to-surface px-4 py-3.5 sm:px-5 sm:py-4',
        'shadow-[0_1px_2px_rgba(0,0,0,0.03)] transition-shadow duration-200 hover:shadow-[0_6px_20px_rgba(0,0,0,0.06)]',
        palette.wash,
        className,
      )}
    >
      {/* Soft light behind the icon, and the icon again as a faint watermark. Both
          are scenery: opacity is low enough that the figure never loses contrast. */}
      <span
        aria-hidden
        className={cn(
          'pointer-events-none absolute -right-6 -top-6 h-24 w-24 rounded-full opacity-[0.12] blur-2xl',
          palette.glow,
        )}
      />
      <Icon
        aria-hidden
        className={cn(
          'pointer-events-none absolute -bottom-5 -right-3 h-24 w-24 -rotate-12 opacity-[0.045]',
          palette.ink,
          size === 'hero' && 'h-28 w-28',
        )}
        strokeWidth={1.5}
      />

      <p className="relative z-10 col-start-1 row-start-1 self-center text-[0.6875rem] font-semibold uppercase leading-tight tracking-[0.07em] text-ink-muted">
        {label}
      </p>
      <span
        className={cn(
          'relative z-10 col-start-2 row-start-1 grid h-9 w-9 shrink-0 place-items-center rounded-xl shadow-sm ring-1 ring-inset',
          size === 'hero' && 'sm:h-10 sm:w-10',
          palette.chip,
        )}
      >
        <Icon aria-hidden className="h-[18px] w-[18px]" strokeWidth={1.9} />
      </span>

      <p
        className={cn(
          'relative z-10 col-span-2 row-start-2 mt-1.5 whitespace-nowrap font-semibold leading-tight tracking-tight tabular',
          size === 'hero' ? 'kpi-value-hero' : 'kpi-value',
          VALUE_TONES[tone],
        )}
      >
        {value ?? <span className="text-base font-normal text-ink-subtle">—</span>}
      </p>

      {detail && (
        <p className="relative z-10 col-span-2 row-start-3 text-caption leading-snug text-ink-muted">{detail}</p>
      )}
    </Card>
  );
}

/**
 * How the cards of a band share a row, by how many there are.
 *
 * Four sit in an even row. Five do not divide a row evenly, and cramming them
 * into five narrow columns leaves each about 140px of figure on a laptop screen —
 * too tight for "Rs 1,234,567.00". So five become two wide cards over three
 * narrower ones on a six-column grid, which also puts the two headline figures
 * first and largest. Three simply split the row.
 */
function layoutFor(count: number): { grid: string; span: (index: number) => string; hero: (index: number) => boolean } {
  if (count === 5) {
    return {
      grid: 'grid-cols-2 sm:grid-cols-6',
      // On a phone: two across, the odd fifth taking the whole last row.
      span: (index) => (index < 2 ? 'sm:col-span-3' : index === 4 ? 'col-span-2 sm:col-span-2' : 'sm:col-span-2'),
      hero: (index) => index < 2,
    };
  }
  if (count === 3) return { grid: 'grid-cols-1 sm:grid-cols-3', span: () => '', hero: () => false };
  return { grid: 'grid-cols-2 lg:grid-cols-4', span: () => '', hero: () => false };
}

export interface KpiBandProps {
  /** Accessible name of the group, e.g. "Sales totals". */
  label: string;
  /**
   * What the figures cover, as short phrases — `['Today', 'Iqbal Town']`. Shown as
   * a caption above the cards, because a total with no stated scope is a total
   * nobody can trust: the same card reads very differently over "All time" and
   * over "Today".
   */
  scope?: string[];
  /** True until the first answer arrives: the band shows bars, never labels. */
  isPending?: boolean;
  /** True while a *new* answer is on its way and the old one is still showing. */
  isRefreshing?: boolean;
  isError?: boolean;
  onRetry?: () => void;
  /** Rendered in place of the figures when there is a more helpful thing to say. */
  children: ReactNode;
  className?: string;
}

export function KpiBand({
  label,
  scope,
  isPending = false,
  isRefreshing = false,
  isError = false,
  onRetry,
  children,
  className,
}: KpiBandProps) {
  const cards = Children.toArray(children).filter(isValidElement) as ReactElement<KpiCardProps>[];
  const layout = layoutFor(cards.length);

  return (
    <section aria-label={label} aria-busy={isPending || isRefreshing} className={cn('mb-6', className)}>
      {scope && scope.length > 0 && (
        // Announced politely: the scope changes under the user's hands as they pick
        // filters, and the figures change with it, so the words are worth speaking.
        // A live region but deliberately not `role="status"`. Screens already own that
        // role for their own confirmations ("Stock recorded"), and two of them on one
        // page leave a screen reader — and any test asking for *the* status — with
        // nothing to say which is which.
        <p aria-live="polite" className="mb-2.5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-caption text-ink-muted">
          <span>Showing</span>
          {scope.map((part) => (
            <span
              key={part}
              className="rounded-full border border-line bg-surface px-2.5 py-0.5 font-medium text-ink shadow-[0_1px_0_rgba(0,0,0,0.02)]"
            >
              {part}
            </span>
          ))}
        </p>
      )}

      {isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-xl border border-danger-line bg-danger-surface px-4 py-3 text-body-sm text-danger"
        >
          <AlertCircle aria-hidden className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1">The figures could not be loaded.</span>
          {onRetry && (
            <Button size="sm" variant="secondary" onClick={onRetry}>
              <RotateCw aria-hidden className="h-3.5 w-3.5" />
              Retry
            </Button>
          )}
        </div>
      ) : isPending ? (
        <div className={cn('grid gap-3 sm:gap-4', layout.grid)}>
          <span aria-live="polite" className="sr-only">
            Loading figures…
          </span>
          {cards.map((_, index) => (
            <div
              key={index}
              aria-hidden
              className={cn(
                'min-w-0 rounded-xl border border-line bg-surface px-4 py-3.5 shadow-sm sm:px-5 sm:py-4',
                layout.span(index),
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <Skeleton className="h-3 w-24" />
                <Skeleton className="h-9 w-9 rounded-xl" />
              </div>
              <Skeleton className="mt-2 h-7 w-32" />
              <Skeleton className="mt-2.5 h-3 w-20" />
            </div>
          ))}
        </div>
      ) : (
        <div
          className={cn(
            'grid gap-3 transition-opacity duration-200 sm:gap-4',
            layout.grid,
            // The old figures stay up while a new filter's answer loads, dimmed
            // so they are not mistaken for it.
            isRefreshing && 'opacity-60',
          )}
        >
          {cards.map((card, index) =>
            cloneElement(card, {
              key: card.key ?? card.props.label,
              size: card.props.size ?? (layout.hero(index) ? 'hero' : 'regular'),
              className: cn(layout.span(index), card.props.className),
            }),
          )}
        </div>
      )}
    </section>
  );
}
