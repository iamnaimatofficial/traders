import { CircleCheck } from 'lucide-react';
import { BrandMark } from './brand-mark';

/**
 * The sales slip on the sign-in screen's navy panel.
 *
 * A picture of what this app produces all day, with the shop's own name at the
 * top, so the first thing on screen says "this is where you bill". It is drawn
 * with grey bars rather than items and prices: nothing on it can be wrong for a
 * particular shop, and nothing has to be kept in step with the invoice layout.
 *
 * Paper is paper in both themes (white, with its own ink), so its colours are
 * the `.auth-paper` variables in `globals.css`, not the theme's. The whole thing
 * is decoration, hidden from assistive technology: the name beside the form is
 * the one that is read out.
 */

/** Two bars per line, the description and its amount, as widths of the slip. */
const LINES: ReadonlyArray<readonly [string, string]> = [
  ['w-[56%]', 'w-[16%]'],
  ['w-[44%]', 'w-[18%]'],
  ['w-[62%]', 'w-[14%]'],
  ['w-[38%]', 'w-[20%]'],
  ['w-[52%]', 'w-[16%]'],
];

const MINI_LINES: ReadonlyArray<readonly [string, string]> = [
  ['w-[60%]', 'w-[18%]'],
  ['w-[46%]', 'w-[20%]'],
  ['w-[54%]', 'w-[16%]'],
];

const BAR = 'block rounded bg-[hsl(var(--paper-bar))]';
const RULE = 'border-t-[1.5px] border-dashed border-[hsl(var(--paper-rule))]';

/** Desktop: the slip tilted over a second sheet, centred in the navy column. */
export function SalesSlip({ name, mark }: { name: string; mark: string }) {
  return (
    <div aria-hidden className="auth-paper auth-art relative h-[32.25rem] w-[20.625rem]">
      <div className="absolute left-12 top-9 h-[30rem] w-full rotate-[5deg] rounded-lg border border-sidebar-line bg-sidebar-raised" />

      <div className="auth-slip relative -rotate-3 rounded-t-lg bg-[hsl(var(--paper))] px-[1.625rem] pb-[1.875rem] pt-[1.625rem] text-[hsl(var(--paper-ink))] shadow-[0_50px_80px_-30px_rgb(0_0_0/0.65)]">
        <div className="flex items-center gap-[0.6875rem]">
          <BrandMark mark={mark} size="sm" />
          <div className="min-w-0">
            <span className="line-clamp-2 block text-[0.90625rem] font-bold leading-tight tracking-tight">{name}</span>
            <span className="block text-[0.71875rem] text-[hsl(var(--paper-muted))]">Sales invoice</span>
          </div>
        </div>

        <div className="mt-4 flex gap-2.5">
          <span className={`${BAR} h-2 w-[34%]`} />
          <span className={`${BAR} h-2 w-[22%]`} />
        </div>

        <div className={`mb-1.5 mt-[1.125rem] ${RULE}`} />

        {LINES.map(([description, amount]) => (
          <div key={description + amount} className="mt-[0.6875rem] flex justify-between gap-3.5">
            <span className={`${BAR} h-2 ${description}`} />
            <span className={`${BAR} h-2 ${amount}`} />
          </div>
        ))}

        <div className={`mb-1.5 mt-[1.125rem] ${RULE}`} />

        <div className="mt-3.5 flex items-center justify-between text-[0.8125rem] font-bold">
          <span>Total</span>
          <span className="block h-[0.8125rem] w-[38%] rounded-[5px] bg-[hsl(var(--paper-ink))]" />
        </div>

        <span className="mt-4 inline-flex items-center gap-1.5 rounded-full bg-[hsl(var(--paper-ok-surface))] py-1 pl-[7px] pr-2.5 text-xs font-semibold text-[hsl(var(--paper-ok))]">
          <CircleCheck className="h-[15px] w-[15px]" />
          Paid
        </span>

        <div className="auth-barcode mt-5 h-8" />
      </div>
    </div>
  );
}

/** Phone: a small slip peeking out from under the sheet that holds the form. */
export function MiniSlip({ name, mark }: { name: string; mark: string }) {
  return (
    <div
      aria-hidden
      className="auth-paper absolute -bottom-4 right-[1.625rem] h-[8.25rem] w-[9.75rem] rotate-[4deg] rounded-t-md bg-[hsl(var(--paper))] p-3.5 text-[hsl(var(--paper-ink))] shadow-[0_20px_40px_-14px_rgb(0_0_0/0.6)] lg:hidden"
    >
      <div className="flex items-center gap-[0.6875rem]">
        <BrandMark mark={mark} size="sm" />
        <span className="line-clamp-2 min-w-0 text-[0.6875rem] font-bold leading-tight tracking-tight">{name}</span>
      </div>
      {MINI_LINES.map(([description, amount]) => (
        <div key={description + amount} className="mt-2 flex justify-between gap-3.5">
          <span className={`${BAR} h-1.5 ${description}`} />
          <span className={`${BAR} h-1.5 ${amount}`} />
        </div>
      ))}
    </div>
  );
}
