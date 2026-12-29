import { cn } from '@/lib/utils';

export const Total = ({ amount, className, ...props }) => (
  <p className={cn('flex items-baseline justify-between gap-3', className)}>
    <strong className="text-[17px] font-extrabold">Total</strong>
    <strong className="text-2xl leading-8 font-extrabold tracking-[-0.015em] lg:text-[26px]" {...props}>
      {amount}
    </strong>
  </p>
);
