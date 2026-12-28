import { statusName } from '@/lib/order-progress';
import { cn } from '@/lib/utils';

const TONES = { pending: 'bg-link-tint text-link', delivered: 'bg-pressed text-ink', cancelled: 'bg-rose-tint text-rose' };

export const StatusPill = ({ order }) => (
  <span className={cn('shrink-0 rounded-full px-2.75 py-0.75 text-[13px] leading-4.5 font-semibold', TONES[order.status] ?? 'bg-leaf-tint text-leaf')}>{statusName(order)}</span>
);
