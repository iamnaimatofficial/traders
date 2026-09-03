import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Card } from './card';

/**
 * A single headline figure.
 *
 * One component replaces four near-identical tiles that had drifted apart on
 * the dashboard, the payments screen and the stock screen.
 *
 * ---------------------------------------------------------------------------
 * DOM CONTRACT — do not change without checking the screens that assert on it.
 *
 *   <Card>                        <- the element `closest('div')` resolves to
 *     [<Link>]                    <- an <a>; transparent to closest('div')
 *       [<span> icon </span>]     <- a <span>; also transparent
 *       <p> label </p>            <- MUST be a <p>, and MUST have no <div>
 *       <p> value </p>               between it and the Card
 *       [<p> detail </p>]
 *     [</Link>]
 *   </Card>
 *
 * Three screens find a tile by its label text and then read the value from the
 * nearest `div` ancestor, and the stock screen additionally disambiguates its
 * tile label from a row badge with `{ selector: 'p' }`. So the label element and
 * the absence of an intervening `<div>` are both load-bearing.
 *
 * The icon variant lays out with a grid on the anchor rather than wrapping the
 * text in a container, because a wrapper would either be a `<div>` (breaking the
 * lookup) or a `<span>` (which cannot legally contain a `<p>`).
 * ---------------------------------------------------------------------------
 *
 * There is deliberately no `aria-live` on the value. These figures refresh on a
 * background refetch the operator is not waiting on, and announcing a bare
 * number with no label — which is what a live region on the value alone does —
 * is noise rather than information.
 */

export type StatTone = 'default' | 'success' | 'warning' | 'danger' | 'accent';

const VALUE_TONES: Record<StatTone, string> = {
  default: 'text-ink',
  success: 'text-success',
  warning: 'text-warning',
  danger: 'text-danger',
  accent: 'text-accent',
};

const ICON_TONES: Record<StatTone, string> = {
  default: 'bg-surface-sunken text-ink-muted',
  success: 'bg-success-surface text-success',
  warning: 'bg-warning-surface text-warning',
  danger: 'bg-danger-surface text-danger',
  accent: 'bg-accent-surface text-accent',
};

/**
 * Identity tints for the icon chip.
 *
 * Kept separate from `tone` on purpose. `tone` reports a state — a low-stock
 * count is amber because something needs attention. `accent` only distinguishes
 * one headline figure from its neighbours, so a band of KPIs is scannable
 * instead of being six identical grey cards. Nothing is ever encoded by colour
 * alone: every tile still carries its label and its figure.
 */
export type StatAccent = 'blue' | 'teal' | 'violet' | 'rose' | 'amber' | 'green' | 'neutral';

const ICON_ACCENTS: Record<StatAccent, string> = {
  blue: 'bg-tint-blue-surface text-tint-blue',
  teal: 'bg-tint-teal-surface text-tint-teal',
  violet: 'bg-tint-violet-surface text-tint-violet',
  rose: 'bg-tint-rose-surface text-tint-rose',
  amber: 'bg-tint-amber-surface text-tint-amber',
  green: 'bg-tint-green-surface text-tint-green',
  neutral: 'bg-surface-sunken text-ink-muted',
};

export interface StatTileProps {
  label: string;
  /**
   * Already formatted by the caller — this component never touches numbers.
   *
   * `undefined` renders the em-dash placeholder, which is how every one of these
   * tiles showed a figure that had not arrived yet. Handling it here means a
   * caller cannot forget, and there is no shared helper function to import.
   */
  value: ReactNode;
  /** Secondary line, e.g. "3 invoices". */
  detail?: ReactNode;
  icon?: LucideIcon;
  tone?: StatTone;
  /** Identity colour for the icon chip. Decorative, never a status. */
  accent?: StatAccent;
  /** `primary` is a money headline; `secondary` is a supporting count. */
  emphasis?: 'primary' | 'secondary';
  /** Makes the whole tile a link. */
  to?: string;
  className?: string;
}

export function StatTile({
  label,
  value,
  detail,
  icon: Icon,
  tone = 'default',
  accent,
  emphasis = 'primary',
  to,
  className,
}: StatTileProps) {
  const body = (
    <>
      {Icon && (
        <span
          className={cn(
            'row-span-2 grid h-11 w-11 shrink-0 place-items-center self-center rounded-lg',
            // An explicit accent wins; otherwise the chip follows the status tone.
            accent ? ICON_ACCENTS[accent] : ICON_TONES[tone],
          )}
        >
          <Icon aria-hidden className="h-5 w-5" />
        </span>
      )}
      <p className={cn('overline', Icon && 'col-start-2')}>{label}</p>
      <p
        className={cn(
          'tabular font-semibold',
          emphasis === 'primary' ? 'mt-1 text-h1' : 'text-h2',
          Icon && 'col-start-2 mt-0',
          VALUE_TONES[tone],
        )}
      >
        {value ?? <span className="text-base font-normal text-ink-subtle">—</span>}
      </p>
      {detail && <p className={cn('mt-1 text-caption text-ink-muted', Icon && 'col-start-2')}>{detail}</p>}
    </>
  );

  const layout = Icon ? 'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3' : 'block';

  // Without a link the layout goes on the Card itself rather than on an inner
  // wrapper: a wrapping <div> would become what `closest('div')` resolves to,
  // which is exactly the contract documented above.
  return (
    <Card
      className={cn('px-5 py-4', to ? 'transition hover:border-line-strong' : layout, className)}
    >
      {to ? (
        <Link to={to} className={cn('rounded-md', layout)}>
          {body}
        </Link>
      ) : (
        body
      )}
    </Card>
  );
}

/**
 * The band a row of tiles sits in.
 *
 * `md` is included deliberately: the previous grids stepped straight from two
 * columns to four, so a 1024px screen — the most common tablet width in a shop —
 * showed a two-column band with a large empty region beside it.
 */
export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4', className)}>{children}</div>;
}
