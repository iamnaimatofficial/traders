import { Children, isValidElement, useId } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Card } from './card';
import { FigureStrip } from './figure-strip';
import { ChangeChip } from './money-text';
import { stripColumns } from './strip-layout';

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

/**
 * The meaning colour of a figure's icon chip: emerald for money in and profit,
 * amber for money out and things to check, rose for losses and empty stock,
 * indigo for neutral figures.
 */
export type FigureTint = 'indigo' | 'emerald' | 'amber' | 'rose';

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

const CHIP_TINTS: Record<FigureTint, string> = {
  indigo: 'bg-info-surface text-info',
  emerald: 'bg-success-surface text-success',
  amber: 'bg-warning-surface text-warning',
  rose: 'bg-danger-surface text-danger',
};

const METER_TINTS: Record<'emerald' | 'amber', string> = {
  emerald: 'bg-gradient-to-r from-accent-solid to-success-solid',
  amber: 'bg-warning-solid',
};

const CELL_PADDING = 'px-4 py-4 sm:px-5 sm:py-[1.125rem]';

/** A server percentage as a bar width: a finite number held to 0–100. */
function meterWidth(percent: string | null): number {
  const value = Number(percent);
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;
}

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
  /** An icon in a tinted chip beside the label. */
  icon?: LucideIcon;
  /** The chip's meaning colour; indigo unless the figure is money in, money out or a loss. */
  tint?: FigureTint;
  /** How the figure moved against an earlier one; a null `percent` reads "New". */
  change?: { percent: string | null; caption?: ReactNode };
  /** A thin bar for a share or a margin, with its caption beneath. */
  meter?: { percent: string | null; tint: 'emerald' | 'amber'; caption: ReactNode };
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
  icon: Icon,
  tint = 'indigo',
  change,
  meter,
  to,
  className,
}: StatTileProps) {
  // With an icon the cell is a two-column grid: the chip beside the label, and
  // everything after it spanning both columns. A grid rather than a wrapping
  // row keeps the label and the figure free of any <div> between them and the
  // cell, which is the lookup the screens' tests rely on.
  const span = Icon ? 'col-span-2' : undefined;

  const body = (
    <>
      {Icon && (
        <span
          aria-hidden
          className={cn(
            'col-start-1 row-start-1 grid h-[2.125rem] w-[2.125rem] place-items-center rounded-control',
            CHIP_TINTS[tint],
          )}
        >
          <Icon className="h-[1.125rem] w-[1.125rem]" strokeWidth={1.9} />
        </span>
      )}
      <p className={cn('text-body-sm font-medium text-ink-muted', Icon && 'col-start-2 row-start-1 self-center')}>
        {label}
      </p>
      {/* Wraps rather than overflowing: an amount too long for a narrow cell
          breaks at the space after the currency instead of spilling into the
          next figure. */}
      <p
        className={cn(
          'break-words font-extrabold tracking-[-0.03em] tabular',
          Icon ? 'mt-3' : 'mt-1',
          span,
          VALUE_SIZES[emphasis],
          'leading-tight',
          VALUE_TONES[tone],
        )}
      >
        {value ?? <span className="text-base font-normal text-ink-subtle">—</span>}
      </p>
      {change && (
        <p className={cn('mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-ink-muted', span)}>
          <ChangeChip percent={change.percent} />
          {change.caption}
        </p>
      )}
      {meter && (
        <>
          <span aria-hidden className={cn('mt-3 block h-1.5 overflow-hidden rounded-full bg-line-subtle', span)}>
            <span
              className={cn('block h-full rounded-full', METER_TINTS[meter.tint])}
              style={{ width: `${meterWidth(meter.percent)}%` }}
            />
          </span>
          <p className={cn('mt-1.5 text-caption text-ink-muted', span)}>{meter.caption}</p>
        </>
      )}
      {detail && <p className={cn('mt-1.5 text-caption leading-snug text-ink-muted', span)}>{detail}</p>}
    </>
  );

  const layout = Icon ? 'grid grid-cols-[auto_minmax(0,1fr)] content-start gap-x-2.5' : undefined;

  return (
    <Card
      className={cn(
        // A cell, not a card: the strip draws the frame, each cell draws only
        // its top and left hairline. `kpi-card` makes the cell a size container
        // so the figure scales with the cell rather than the viewport.
        'kpi-card min-w-0 rounded-none border-0 border-l border-t border-line-subtle shadow-none',
        to ? 'transition-colors hover:bg-surface-sunken' : [CELL_PADDING, layout],
        className,
      )}
    >
      {to ? (
        // The padding sits on the link so the whole cell is the target. The
        // focus outline is drawn inset because the strip clips its overflow.
        <Link to={to} className={cn('focus-inset block h-full', CELL_PADDING, layout)}>
          {body}
        </Link>
      ) : (
        body
      )}
    </Card>
  );
}

export interface StatGridProps {
  children: ReactNode;
  /**
   * Names the period or subject the figures belong to. When given, the strip
   * becomes a labelled region with its heading in the panel's header row, which
   * is also how a screen with two "Sales" figures keeps them apart.
   */
  title?: string;
  /** A short note beside the title, such as "1 to 14 Nov". */
  meta?: string;
  /** A link or button at the right of the header row. */
  action?: ReactNode;
  className?: string;
}

/** The panel a row of `StatTile`s sits in. Columns follow the number of tiles. */
export function StatGrid({ children, title, meta, action, className }: StatGridProps) {
  const headingId = useId();
  const count = Children.toArray(children).filter(isValidElement).length;

  const header = title ? (
    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle px-5 py-3.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2.5">
        <h2 id={headingId} className="text-[0.9375rem] font-bold tracking-tight text-ink">
          {title}
        </h2>
        {meta && (
          <span className="rounded-full border border-line bg-surface-sunken px-2.5 py-0.5 text-xs font-semibold text-ink-muted">
            {meta}
          </span>
        )}
      </div>
      {action}
    </div>
  ) : undefined;

  const strip = (
    <FigureStrip columns={stripColumns(count)} header={header}>
      {children}
    </FigureStrip>
  );

  if (!title) return <div className={cn('mb-6', className)}>{strip}</div>;

  return (
    <section aria-labelledby={headingId} className={cn('mb-6', className)}>
      {strip}
    </section>
  );
}
