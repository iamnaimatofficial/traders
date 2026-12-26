import { BatteryLow, Store, TriangleAlert } from 'lucide-react';
import { EmptyState } from '@/components/ui/states';
import { InitialsAvatar } from '@/components/ui/initials-avatar';
import { cn } from '@/lib/cn';
import { countOf, formatMoney } from '@/lib/format';
import type { StaffBoard, StaffMember } from './staff-map.api';
import { STATE_TONE, stateText } from './staff-words';

const DOT = { success: 'bg-success-solid', warning: 'bg-warning-solid', neutral: 'bg-line-strong' };
const TEXT = { success: 'text-success', warning: 'text-warning', neutral: 'text-ink-muted' };

/** Those at work first, then those who have finished, then those who have not begun. */
const ORDER = { SILENT: 0, WORKING: 0, ENDED: 1, NOT_STARTED: 2 };

export function StaffList({
  board,
  currency,
  timeZone,
  onPick,
}: {
  board: StaffBoard;
  currency: string;
  timeZone: string | undefined;
  onPick: (userId: string) => void;
}) {
  if (board.staff.length === 0) {
    return (
      <EmptyState title="No order bookers yet" description="Give a user a role that can book orders, and they appear here." />
    );
  }
  const staff = [...board.staff].sort((a, b) => ORDER[a.state] - ORDER[b.state]);
  return (
    <ul className="divide-y divide-line-subtle">
      {staff.map((person) => (
        <li key={person.userId}>
          <Person person={person} now={board.serverTime} currency={currency} timeZone={timeZone} onPick={() => onPick(person.userId)} />
        </li>
      ))}
    </ul>
  );
}

function Person({
  person,
  now,
  currency,
  timeZone,
  onPick,
}: {
  person: StaffMember;
  now: string;
  currency: string;
  timeZone: string | undefined;
  onPick: () => void;
}) {
  const tone = STATE_TONE[person.state];
  const atWork = person.state === 'WORKING' || person.state === 'SILENT';
  const battery = atWork ? person.last?.battery : null;
  return (
    <button
      type="button"
      onClick={onPick}
      className="flex w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-surface-sunken focus-visible:bg-surface-sunken"
    >
      <InitialsAvatar name={person.name} />
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="truncate text-body font-semibold text-ink">{person.name}</span>
        <span className={cn('flex items-center gap-1.5 text-body-sm font-medium', TEXT[tone])}>
          <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', DOT[tone])} />
          {stateText(person, now, timeZone)}
        </span>
        {person.visiting && (
          <span className="flex items-center gap-1.5 text-body-sm text-ink-muted">
            <Store aria-hidden className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">{`At ${person.visiting.customerName}`}</span>
          </span>
        )}
        {battery != null && battery <= 15 && (
          <span className="flex items-center gap-1.5 text-body-sm text-warning">
            <BatteryLow aria-hidden className="h-3.5 w-3.5 shrink-0" />
            {`Battery ${battery}%`}
          </span>
        )}
        {person.last?.mocked && (
          <span className="flex items-center gap-1.5 text-body-sm text-danger">
            <TriangleAlert aria-hidden className="h-3.5 w-3.5 shrink-0" />
            Position may be fake
          </span>
        )}
      </span>
      <span className="grid shrink-0 justify-items-end gap-0.5 text-right">
        <span className="tabular text-body font-semibold text-ink">{formatMoney(person.total, currency)}</span>
        <span className="text-body-sm text-ink-muted">{countOf(person.orders, 'order')}</span>
        <span className="text-body-sm text-ink-muted">{countOf(person.visits, 'visit')}</span>
      </span>
    </button>
  );
}
