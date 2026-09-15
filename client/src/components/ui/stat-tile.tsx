// import type { ReactNode } from 'react';
// import { Link } from 'react-router-dom';
// import type { LucideIcon } from 'lucide-react';
// import { cn } from '@/lib/cn';
// import { Card } from './card';

// /**
//  * A single headline figure.
//  *
//  * One component replaces four near-identical tiles that had drifted apart on
//  * the dashboard, the payments screen and the stock screen.
//  *
//  * ---------------------------------------------------------------------------
//  * DOM CONTRACT — do not change without checking the screens that assert on it.
//  *
//  *   <Card>                        <- the element `closest('div')` resolves to
//  *     [<Link>]                    <- an <a>; transparent to closest('div')
//  *       [<span> icon </span>]     <- a <span>; also transparent
//  *       <p> label </p>            <- MUST be a <p>, and MUST have no <div>
//  *       <p> value </p>               between it and the Card
//  *       [<p> detail </p>]
//  *     [</Link>]
//  *   </Card>
//  *
//  * Three screens find a tile by its label text and then read the value from the
//  * nearest `div` ancestor, and the stock screen additionally disambiguates its
//  * tile label from a row badge with `{ selector: 'p' }`. So the label element and
//  * the absence of an intervening `<div>` are both load-bearing.
//  *
//  * The icon variant lays out with a grid on the anchor rather than wrapping the
//  * text in a container, because a wrapper would either be a `<div>` (breaking the
//  * lookup) or a `<span>` (which cannot legally contain a `<p>`).
//  * ---------------------------------------------------------------------------
//  *
//  * There is deliberately no `aria-live` on the value. These figures refresh on a
//  * background refetch the operator is not waiting on, and announcing a bare
//  * number with no label — which is what a live region on the value alone does —
//  * is noise rather than information.
//  */

// export type StatTone = 'default' | 'success' | 'warning' | 'danger' | 'accent';

// const VALUE_TONES: Record<StatTone, string> = {
//   default: 'text-ink',
//   success: 'text-success',
//   warning: 'text-warning',
//   danger: 'text-danger',
//   accent: 'text-accent',
// };

// const ICON_TONES: Record<StatTone, string> = {
//   default: 'bg-surface-sunken text-ink-muted',
//   success: 'bg-success-surface text-success',
//   warning: 'bg-warning-surface text-warning',
//   danger: 'bg-danger-surface text-danger',
//   accent: 'bg-accent-surface text-accent',
// };

// /**
//  * Identity tints for the icon chip.
//  *
//  * Kept separate from `tone` on purpose. `tone` reports a state — a low-stock
//  * count is amber because something needs attention. `accent` only distinguishes
//  * one headline figure from its neighbours, so a band of KPIs is scannable
//  * instead of being six identical grey cards. Nothing is ever encoded by colour
//  * alone: every tile still carries its label and its figure.
//  */
// export type StatAccent = 'blue' | 'teal' | 'violet' | 'rose' | 'amber' | 'green' | 'neutral';

// const ICON_ACCENTS: Record<StatAccent, string> = {
//   blue: 'bg-tint-blue-surface text-tint-blue',
//   teal: 'bg-tint-teal-surface text-tint-teal',
//   violet: 'bg-tint-violet-surface text-tint-violet',
//   rose: 'bg-tint-rose-surface text-tint-rose',
//   amber: 'bg-tint-amber-surface text-tint-amber',
//   green: 'bg-tint-green-surface text-tint-green',
//   neutral: 'bg-surface-sunken text-ink-muted',
// };

// export interface StatTileProps {
//   label: string;
//   /**
//    * Already formatted by the caller — this component never touches numbers.
//    *
//    * `undefined` renders the em-dash placeholder, which is how every one of these
//    * tiles showed a figure that had not arrived yet. Handling it here means a
//    * caller cannot forget, and there is no shared helper function to import.
//    */
//   value: ReactNode;
//   /** Secondary line, e.g. "3 invoices". */
//   detail?: ReactNode;
//   icon?: LucideIcon;
//   tone?: StatTone;
//   /** Identity colour for the icon chip. Decorative, never a status. */
//   accent?: StatAccent;
//   /** `primary` is a money headline; `secondary` is a supporting count. */
//   emphasis?: 'primary' | 'secondary';
//   /** Makes the whole tile a link. */
//   to?: string;
//   className?: string;
// }

// export function StatTile({
//   label,
//   value,
//   detail,
//   icon: Icon,
//   tone = 'default',
//   accent,
//   emphasis = 'primary',
//   to,
//   className,
// }: StatTileProps) {
//   const body = (
//     <>
//       {Icon && (
//         <span
//           className={cn(
//             'row-span-2 grid h-11 w-11 shrink-0 place-items-center self-center rounded-lg',
//             // An explicit accent wins; otherwise the chip follows the status tone.
//             accent ? ICON_ACCENTS[accent] : ICON_TONES[tone],
//           )}
//         >
//           <Icon aria-hidden className="h-5 w-5" />
//         </span>
//       )}
//       <p className={cn('overline', Icon && 'col-start-2')}>{label}</p>
//       <p
//         className={cn(
//           'tabular font-semibold',
//           emphasis === 'primary' ? 'mt-1 text-h1' : 'text-h2',
//           Icon && 'col-start-2 mt-0',
//           VALUE_TONES[tone],
//         )}
//       >
//         {value ?? <span className="text-base font-normal text-ink-subtle">—</span>}
//       </p>
//       {detail && <p className={cn('mt-1 text-caption text-ink-muted', Icon && 'col-start-2')}>{detail}</p>}
//     </>
//   );

//   const layout = Icon ? 'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3' : 'block';

//   // Without a link the layout goes on the Card itself rather than on an inner
//   // wrapper: a wrapping <div> would become what `closest('div')` resolves to,
//   // which is exactly the contract documented above.
//   return (
//     <Card
//       className={cn('px-5 py-4', to ? 'transition hover:border-line-strong' : layout, className)}
//     >
//       {to ? (
//         <Link to={to} className={cn('rounded-md', layout)}>
//           {body}
//         </Link>
//       ) : (
//         body
//       )}
//     </Card>
//   );
// }

// /**
//  * The band a row of tiles sits in.
//  *
//  * `md` is included deliberately: the previous grids stepped straight from two
//  * columns to four, so a 1024px screen — the most common tablet width in a shop —
//  * showed a two-column band with a large empty region beside it.
//  */
// export function StatGrid({ children, className }: { children: ReactNode; className?: string }) {
//   return <div className={cn('mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4', className)}>{children}</div>;
// }

import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import { ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { Card } from './card';

export type StatTone =
  | 'default'
  | 'success'
  | 'warning'
  | 'danger'
  | 'accent';

export type StatAccent =
  | 'blue'
  | 'teal'
  | 'violet'
  | 'rose'
  | 'amber'
  | 'green'
  | 'neutral';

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

const ICON_ACCENTS: Record<StatAccent, string> = {
  blue: 'bg-tint-blue-surface text-tint-blue',
  teal: 'bg-tint-teal-surface text-tint-teal',
  violet: 'bg-tint-violet-surface text-tint-violet',
  rose: 'bg-tint-rose-surface text-tint-rose',
  amber: 'bg-tint-amber-surface text-tint-amber',
  green: 'bg-tint-green-surface text-tint-green',
  neutral: 'bg-surface-sunken text-ink-muted',
};

/**
 * The soft wash across the card.
 *
 * A tile with a coloured chip and an otherwise white card reads as a white card
 * with a sticker on it. Carrying a little of the accent across the whole
 * surface is what makes a band of these look like a set rather than six
 * identical boxes — and it stays a *wash*: the tint surfaces are already the
 * palest step of each family, taken here at well under half strength and fading
 * out by the middle of the card, so the figure on top never loses contrast.
 *
 * Nothing is encoded by this. The accent is identity, not status — every tile
 * still carries its own label and its own number.
 */
const SURFACE_ACCENTS: Record<StatAccent, string> = {
  blue: 'from-tint-blue-surface/50',
  teal: 'from-tint-teal-surface/50',
  violet: 'from-tint-violet-surface/50',
  rose: 'from-tint-rose-surface/50',
  amber: 'from-tint-amber-surface/50',
  green: 'from-tint-green-surface/50',
  neutral: 'from-surface-sunken/40',
};

const SURFACE_TONES: Record<StatTone, string> = {
  default: 'from-surface-sunken/40',
  success: 'from-success-surface/50',
  warning: 'from-warning-surface/50',
  danger: 'from-danger-surface/50',
  accent: 'from-accent-surface/50',
};

const GLOW_TONES: Record<StatTone, string> = {
  default: 'bg-ink-subtle',
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  accent: 'bg-accent',
};

const GLOW_ACCENTS: Record<StatAccent, string> = {
  blue: 'bg-tint-blue',
  teal: 'bg-tint-teal',
  violet: 'bg-tint-violet',
  rose: 'bg-tint-rose',
  amber: 'bg-tint-amber',
  green: 'bg-tint-green',
  neutral: 'bg-ink-subtle',
};

export interface StatTileProps {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  icon?: LucideIcon;
  tone?: StatTone;
  accent?: StatAccent;
  emphasis?: 'primary' | 'secondary';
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
  const layout = Icon
    ? 'grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3'
    : 'block';

  const iconClassName = accent
    ? ICON_ACCENTS[accent]
    : ICON_TONES[tone];

  const glowClassName = accent
    ? GLOW_ACCENTS[accent]
    : GLOW_TONES[tone];

  const surfaceClassName = accent
    ? SURFACE_ACCENTS[accent]
    : SURFACE_TONES[tone];

  const body = (
    <>
      {/* Ambient glow */}
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute -right-16 -top-16',
          'h-32 w-32 rounded-full blur-3xl',
          'opacity-[0.035] transition-opacity duration-300',
          to && 'group-hover:opacity-[0.09]',
          glowClassName,
        )}
      />

      {/* Top highlight */}
      <span
        aria-hidden="true"
        className={cn(
          'pointer-events-none absolute inset-x-5 top-0 h-px',
          'bg-gradient-to-r from-transparent via-current to-transparent',
          'opacity-[0.08]',
          accent
            ? ICON_ACCENTS[accent].split(' ')[1]
            : 'text-ink-subtle',
        )}
      />

      {Icon && (
        <span
          className={cn(
            'relative z-10 row-span-2 grid h-11 w-11 shrink-0',
            'place-items-center self-center rounded-xl',
            'border border-black/[0.035]',
            'shadow-[0_1px_2px_rgba(0,0,0,0.04)]',
            'transition-all duration-300',
            to && 'group-hover:scale-[1.03] group-hover:shadow-sm',
            iconClassName,
          )}
        >
          <Icon
            aria-hidden="true"
            className="h-[19px] w-[19px] stroke-[1.8]"
          />
        </span>
      )}

      <p
        className={cn(
          'relative z-10',
          'tracking-[0.07em]',
          Icon && 'col-start-2',
        )}
      >
        {label}
      </p>

      <p
        className={cn(
          'relative z-10 tabular font-semibold tracking-tight',
          emphasis === 'primary'
            ? 'mt-1 text-h1'
            : 'text-h2',
          Icon && 'col-start-2 mt-0',
          VALUE_TONES[tone],
        )}
      >
        {value ?? (
          <span className="text-base font-normal text-ink-subtle">
            —
          </span>
        )}
      </p>

      {detail && (
        <p
          className={cn(
            'relative z-10 mt-1 text-caption text-ink-muted',
            Icon && 'col-start-2',
          )}
        >
          {detail}
        </p>
      )}

      {to && (
        <span
          aria-hidden="true"
          className={cn(
            'absolute right-4 top-4 z-10',
            'grid h-7 w-7 place-items-center rounded-lg',
            'bg-surface-sunken/70 text-ink-subtle',
            'opacity-0 translate-y-0.5',
            'transition-all duration-200',
            'group-hover:opacity-100 group-hover:translate-y-0',
          )}
        >
          <ArrowUpRight className="h-3.5 w-3.5" />
        </span>
      )}
    </>
  );

  return (
    <Card
      className={cn(
        'group relative overflow-hidden',
        'border border-line/70',
        // The wash runs from the accent's palest step at the top-left out to
        // the plain surface by the middle, so it is scenery behind the figure
        // rather than a block the figure has to sit on.
        'bg-gradient-to-br via-surface to-surface',
        surfaceClassName,
        'px-5 py-4',
        'shadow-[0_1px_2px_rgba(0,0,0,0.025)]',
        'transition-all duration-200 ease-out',
        to && [
          'cursor-pointer',
          'hover:-translate-y-0.5',
          'hover:border-line-strong',
          'hover:shadow-[0_8px_24px_rgba(0,0,0,0.055)]',
          'active:translate-y-0',
        ],
        !to && layout,
        className,
      )}
    >
      {to ? (
        <Link
          to={to}
          className={cn(
            'relative rounded-md outline-none',
            layout,
            'focus-visible:ring-2',
            'focus-visible:ring-accent/40',
            'focus-visible:ring-offset-2',
          )}
        >
          {body}
        </Link>
      ) : (
        body
      )}
    </Card>
  );
}

export function StatGrid({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // `grid-cols-1` rather than letting the single column be implicit: an
        // implicit column is sized to its content and cannot shrink below it,
        // so one tile with a long unbroken figure widens the whole page on a
        // phone. Tailwind's `grid-cols-1` is `repeat(1, minmax(0, 1fr))`.
        'mb-6 grid grid-cols-1 gap-4',
        'sm:grid-cols-2',
        'lg:grid-cols-4',
        className,
      )}
    >
      {children}
    </div>
  );
}