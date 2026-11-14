import { Children, Fragment, cloneElement, isValidElement } from 'react';
import type { ReactElement, ReactNode } from 'react';
import { AlertCircle, RotateCw } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Button } from './button';
import { FigureStrip } from './figure-strip';
import { FigureCellSkeleton } from './skeleton';
import { StatTile } from './stat-tile';
import type { StatTone } from './stat-tile';
import { stripColumns } from './strip-layout';

/**
 * The band of headline figures at the top of a module screen.
 *
 * Built from the dashboard's own pieces — each card is a `StatTile` cell and
 * the band is the same `FigureStrip` — so a figure looks the same wherever it
 * appears. What this band adds is knowing it describes a *filtered list*: it
 * says exactly what the figures cover, keeps the old figures up (dimmed) while
 * a new filter's answer loads, and lays five figures out as two wide headline
 * cells over three.
 *
 * The DOM contract is `StatTile`'s: find a card by its label, read the figure
 * from the nearest `div`.
 *
 * Loading follows the house rule from `skeleton.tsx`: while the first answer
 * is awaited the band shows bars only, never labels. A label that appeared one
 * commit before its figure would let a test (or a fast reader) find the card
 * and read an empty value.
 */

export type KpiTone = Exclude<StatTone, 'accent'>;
export type KpiSize = 'hero' | 'regular';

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
  /** Colours the figure itself. For state ("3 over limit"), not decoration. */
  tone?: KpiTone;
  /** Set by the band, which knows how many cards share the row. */
  size?: KpiSize;
  className?: string;
}

export function KpiCard({ label, value, detail, tone = 'default', size = 'regular', className }: KpiCardProps) {
  return (
    <StatTile
      label={label}
      value={value}
      detail={detail}
      tone={tone}
      emphasis={size === 'hero' ? 'hero' : 'primary'}
      className={className}
    />
  );
}

/**
 * How the cards of a band share a row, by how many there are.
 *
 * Five do not divide a row evenly, and five narrow columns leave each about
 * 140px of figure on a laptop screen — too tight for "Rs 1,234,567.00". So five
 * become two wide cells over three narrower ones on a six-column grid, which
 * also puts the two headline figures first and largest. Every other count
 * follows the shared strip rule.
 */
function layoutFor(count: number): { columns: string; span: (index: number) => string; hero: (index: number) => boolean } {
  if (count === 5) {
    return {
      columns: 'grid-cols-2 sm:grid-cols-6',
      // On a phone: two across, the odd fifth taking the whole last row.
      span: (index) => (index < 2 ? 'sm:col-span-3' : index === 4 ? 'col-span-2 sm:col-span-2' : 'sm:col-span-2'),
      hero: (index) => index < 2,
    };
  }
  return { columns: stripColumns(count), span: () => '', hero: () => false };
}

export interface KpiBandProps {
  /** Accessible name of the group, e.g. "Sales totals". */
  label: string;
  /**
   * What the figures cover, as short phrases — `['Today', 'Iqbal Town']`. Shown
   * above the band, because a total with no stated scope is a total nobody can
   * trust: the same card reads very differently over "All time" and "Today".
   */
  scope?: string[];
  /** True until the first answer arrives: the band shows bars, never labels. */
  isPending?: boolean;
  /** True while a *new* answer is on its way and the old one is still showing. */
  isRefreshing?: boolean;
  isError?: boolean;
  onRetry?: () => void;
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
        <p aria-live="polite" className="mb-2 text-caption text-ink-muted">
          <span>Showing</span>{' '}
          {scope.map((part, index) => (
            <Fragment key={part}>
              {index > 0 && ', '}
              <span className="font-medium text-ink">{part}</span>
            </Fragment>
          ))}
        </p>
      )}

      {isError ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border border-danger-line bg-danger-surface px-4 py-3 text-body-sm text-danger"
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
        <>
          <span aria-live="polite" className="sr-only">
            Loading figures…
          </span>
          <FigureStrip aria-hidden columns={layout.columns}>
            {cards.map((_, index) => (
              <FigureCellSkeleton key={index} className={layout.span(index)} />
            ))}
          </FigureStrip>
        </>
      ) : (
        <FigureStrip
          columns={layout.columns}
          // The old figures stay up while a new filter's answer loads, dimmed so
          // they are not mistaken for it.
          className={cn('transition-opacity duration-200', isRefreshing && 'opacity-60')}
        >
          {cards.map((card, index) =>
            cloneElement(card, {
              key: card.key ?? card.props.label,
              size: card.props.size ?? (layout.hero(index) ? 'hero' : 'regular'),
              className: cn(layout.span(index), card.props.className),
            }),
          )}
        </FigureStrip>
      )}
    </section>
  );
}
