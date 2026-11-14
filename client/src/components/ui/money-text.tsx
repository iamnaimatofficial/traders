import { ArrowDownRight, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatChange, formatMoney, moneyParts } from '@/lib/format';

/**
 * An amount with the rupees leading: "Rs" and the paisa are set smaller and
 * quieter (`.money-cur`, `.money-dec`), so a figure reads at a glance.
 *
 * The whole amount is also written once, as plain text, for screen readers —
 * the split pieces are hidden from them — which is also what lets a search for
 * "4,350.00" find the figure.
 */
export function MoneyText({
  value,
  currency = 'PKR',
  className,
}: {
  value: string | number | null | undefined;
  currency?: string;
  className?: string;
}) {
  const parts = moneyParts(value, currency);
  if (!parts) return <span className={className}>{formatMoney(value, currency)}</span>;

  return (
    <span className={cn('whitespace-nowrap', className)}>
      <span className="sr-only">{formatMoney(value, currency)}</span>
      <span aria-hidden>
        {parts.sign}
        <span className="money-cur">{parts.prefix}</span>
        {parts.whole}
        <span className="money-dec">{parts.fraction}</span>
      </span>
    </span>
  );
}

const CHIP = 'inline-flex items-center gap-0.5 rounded-full py-0.5 pl-1 pr-2 text-xs font-bold tabular';

/**
 * How a figure moved against the one it is compared with: ▲ in emerald, ▼ in
 * rose, the size as a percentage. With nothing to compare against — a new shop,
 * a first week — it says "New" rather than an infinite rise.
 */
export function ChangeChip({ percent, className }: { percent: string | null; className?: string }) {
  if (percent === null) {
    return <span className={cn(CHIP, 'px-2 bg-info-surface text-info', className)}>New</span>;
  }

  const rising = Number(percent) >= 0;
  const Arrow = rising ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn(CHIP, rising ? 'bg-success-surface text-success' : 'bg-danger-surface text-danger', className)}>
      <Arrow aria-hidden className="h-3.5 w-3.5" strokeWidth={2.4} />
      <span className="sr-only">{rising ? 'Up ' : 'Down '}</span>
      {formatChange(percent)}
    </span>
  );
}
