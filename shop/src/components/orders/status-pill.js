import { statusName } from '@/lib/order-progress';
import { cn } from '@/lib/utils';

const TONES = { delivered: 'bg-tint text-ink', cancelled: 'bg-rose-tint text-rose' };

export const StatusPill = ({ order }) => (
  <span className={cn('shrink-0 rounded-sm px-2.5 py-0.75 text-[13px] leading-4.5 font-bold', TONES[order.status] ?? 'bg-yellow text-navy')}>{statusName(order)}</span>
);
