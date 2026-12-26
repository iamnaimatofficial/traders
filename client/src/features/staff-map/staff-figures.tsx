import { Banknote, ClipboardList, MapPin, UserCheck, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import type { StaffBoard } from './staff-map.api';

/** One figure in its own colour. Each colour stands for the same thing here as in the rest of the POS. */
function Figure({ icon: Icon, label, value, className }: { icon: LucideIcon; label: string; value: string; className: string }) {
  return (
    <div className={cn('flex min-w-[8.25rem] shrink-0 items-center gap-2.5 rounded-lg px-3 py-2.5 shadow-md lg:min-w-0 lg:shadow-none', className)}>
      <Icon aria-hidden className="h-5 w-5 shrink-0" strokeWidth={1.9} />
      <span className="grid min-w-0">
        <span className="whitespace-nowrap text-caption font-medium">{label}</span>
        <span className="tabular truncate text-h2 font-bold leading-tight">{value}</span>
      </span>
    </div>
  );
}

export function StaffFigures({ totals, currency, className }: { totals: StaffBoard['totals']; currency: string; className?: string }) {
  return (
    <section aria-label="Today" className={className}>
      <Figure icon={Banknote} label="Booked" value={formatMoney(totals.total, currency)} className="bg-brand text-brand-ink lg:col-span-2" />
      <Figure icon={UserCheck} label="At work" value={String(totals.working)} className="bg-success-surface text-success" />
      <Figure icon={ClipboardList} label="Orders" value={String(totals.orders)} className="bg-info-surface text-info" />
      <Figure icon={Wallet} label="Cash received" value={formatMoney(totals.cashReceived, currency)} className="bg-warning-surface text-warning" />
      <Figure icon={MapPin} label="Visits" value={String(totals.visits)} className="bg-avatar-violet-surface text-avatar-violet" />
    </section>
  );
}
