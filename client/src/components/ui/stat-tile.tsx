import { Children, isValidElement, useId } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { cn } from '@/lib/cn';
import { Card } from './card';

/**
 * Headline figures, laid out like the totals line of a statement.
 *
 * A figure is a label, the number and at most one line of detail — no icon
 * badge, no colour wash, no hover lift. Colour on the number means the number
 * is a state (a loss, a shortage), never decoration. A band of figures is one
 * bordered strip with hairlines between its cells rather than a scatter of
 * floating cards, so a row reads as one statement about one period.
 *
 * ---------------------------------------------------------------------------
 * DOM CONTRACT — screens and their tests depend on it.
 *
 *   <Card>                    <- `data-slot="card"`; what `closest('div')` finds
 *     [<a>]                   <- only when the tile links somewhere
 *       <p> label </p>        <- a <p>, with no <div> between it and the Card
 *       <p> value </p>
 *       [<p> detail </p>]
 *     [</a>]
 *   </Card>
 *
 * Screens find a tile by its label and read the value from the nearest `div`
 * ancestor, so a wrapper `div` anywhere inside the Card breaks every one of them.
 * ---------------------------------------------------------------------------
 *
 * There is deliberately no `aria-live` on the value: these figures refresh on
 * background refetches nobody is waiting on, and announcing a bare number with
 * no label is noise rather than information.
 */

export type StatTone = 'default' | 'success' | 'warning' | 'danger' | 'accent';

/**
 * `hero` and `primary` size the figure against its own cell (see `.kpi-value`
 * in globals.css), so a long rupee amount fits a narrow cell and fills a wide
 * one. `secondary` is a supporting count.
 */
export type StatEmphasis = 'hero' | 'primary' | 'secondary';

const VALUE_TONES: Record<StatTone, string> = {
  default: 'text-ink',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  accent: 'text-accent',
};

const VALUE_SIZES: Record<StatEmphasis, string> = {
  hero: 'kpi-value-hero',
  primary: 'kpi-value',
  secondary: 'text-h3',
};

const CELL_PADDING = 'px-4 py-3 sm:px-5 sm:py-4';

export interface StatTileProps {
  label: string;
  /**
   * Already formatted by the caller; this component never touches numbers.
   * `undefined` renders a dash, so a figure that has not arrived can never be
   * mistaken for one that is zero.
   */
  value: ReactNode;
  /** The line beneath the figure: a count, a share, what it is made of. */
  detail?: ReactNode;
  /** Colours the figure itself. For a state ("a loss"), never for decoration. */
  tone?: StatTone;
  emphasis?: StatEmphasis;
  /** Makes the whole cell a link to the screen behind the figure. */
  to?: string;
  className?: string;
}

export function StatTile({
  label,
  value,
  detail,
  tone = 'default',
  emphasis = 'primary',
  to,
  className,
}: StatTileProps) {
  const body = (
    <>
      <p className="text-body-sm text-ink-muted">{label}</p>
      {/* Wraps rather than overflowing: an amount too long for a narrow cell
          breaks at the space after the currency instead of spilling into the
          next figure. */}
      <p
        className={cn(
          'mt-1 break-words font-semibold tracking-tight tabular',
          VALUE_SIZES[emphasis],
          'leading-tight',
          VALUE_TONES[tone],
        )}
      >
        {value ?? <span className="text-base font-normal text-ink-subtle">—</span>}
      </p>
      {detail && <p className="mt-1 text-caption leading-snug text-ink-muted">{detail}</p>}
    </>
  );

  return (
    <Card
      className={cn(
        // A cell, not a card: `StatGrid` draws the frame, each cell draws only
        // its top and left hairline. `kpi-card` makes the cell a size container
        // so the figure scales with the cell rather than the viewport.
        'kpi-card min-w-0 rounded-none border-0 border-l border-t',
        to ? 'transition-colors hover:bg-surface-sunken' : CELL_PADDING,
        className,
      )}
    >
      {to ? (
        // The padding sits on the link so the whole cell is the target. The
        // focus outline is drawn inset because the strip clips its overflow.
        <Link to={to} className={cn('focus-inset block h-full', CELL_PADDING)}>
          {body}
        </Link>
      ) : (
        body
      )}
    </Card>
  );
}

/** Full-width column counts. Literal class names, so Tailwind can see them. */
const WIDE_COLUMNS = {
  1: 'lg:grid-cols-1',
  2: 'lg:grid-cols-2',
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
} as const;

/**
 * How many columns a strip takes at full width.
 *
 * Up to four figures share one row. Beyond that the rows are kept even where
 * the count allows — six figures read as two rows of three, not four and two —
 * because a half-empty last row looks like something failed to load.
 */
function wideColumnsFor(count: number): keyof typeof WIDE_COLUMNS {
  if (count <= 1) return 1;
  if (count <= 4) return count as 2 | 3 | 4;
  if (count % 4 === 0) return 4;
  if (count % 3 === 0) return 3;
  return 4;
}

export interface StatGridProps {
  children: ReactNode;
  /**
   * Names the period or subject the figures belong to. When given, the strip
   * becomes a labelled region under a heading, which is also how a screen with
   * two "Sales" figures keeps them apart.
   */
  title?: string;
  className?: string;
}

/**
 * The strip a row of `StatTile`s sits in.
 *
 * One frame with hairlines between the cells. Each cell draws only its top and
 * left edge; the inner grid is pulled out by a pixel on every side so the
 * outermost of those edges fall under the frame's clipped border. That keeps
 * the dividers right at every column count and leaves an unfilled last-row
 * cell as plain surface rather than a grey block.
 */
export function StatGrid({ children, title, className }: StatGridProps) {
  const headingId = useId();
  const count = Children.toArray(children).filter(isValidElement).length;

  const strip = (
    <div className="overflow-hidden rounded-lg border border-line bg-surface">
      <div className={cn('-m-px grid', count > 1 ? 'grid-cols-2' : 'grid-cols-1', WIDE_COLUMNS[wideColumnsFor(count)])}>
        {children}
      </div>
    </div>
  );

  if (!title) return <div className={cn('mb-6', className)}>{strip}</div>;

  return (
    <section aria-labelledby={headingId} className={cn('mb-6', className)}>
      <h2 id={headingId} className="mb-2 text-h3 text-ink">
        {title}
      </h2>
      {strip}
    </section>
  );
}
