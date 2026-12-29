import { describeStock } from '@/lib/stock';
import { cn } from '@/lib/utils';

const LOOK = {
  in: ['text-leaf', 'bg-leaf'],
  low: ['text-amber', 'bg-amber-dot'],
  out: ['text-quiet', 'bg-line-strong'],
};

export function StockLabel({ product, className }) {
  const { state, label } = describeStock(product);
  const [text, dot] = LOOK[state];
  return (
    <span className={cn('inline-flex items-center gap-1.5 text-[13px] leading-4.5 font-semibold', text, className)}>
      <span aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', dot)} />
      {label}
    </span>
  );
}
