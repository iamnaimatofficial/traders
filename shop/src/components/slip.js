import { cn } from '@/lib/utils';

/** White paper with a torn bottom edge: what an order looks like everywhere in the shop. */
export const Slip = ({ className, children }) => (
  <div className="drop-shadow-(--slip) [--slip:0_1px_2px_rgb(19_22_36/0.18)]">
    <div className="torn rounded-t-card bg-white">
      <div className={cn('px-4 pt-1 pb-3', className)}>{children}</div>
    </div>
  </div>
);

export const Total = ({ amount, className }) => (
  <p className={cn('flex items-baseline justify-between gap-3 pt-3.5 pb-1', className)}>
    <span className="text-base font-semibold">Total</span>
    <span className="text-[25px] leading-7.5 font-extrabold tracking-[-0.022em] lg:text-[28px] lg:leading-8.5">{amount}</span>
  </p>
);
