import type { MapPin } from './map-canvas';
import type { StaffDay, StaffMember, StaffState, StaffVisit } from './staff-map.api';

/** How the staff map puts things: in words first, with the colour only repeating them. */

export type PinTone = 'success' | 'warning' | 'neutral' | 'info' | 'violet';

export const STATE_TONE: Record<StaffState, 'success' | 'warning' | 'neutral'> = {
  WORKING: 'success',
  SILENT: 'warning',
  ENDED: 'neutral',
  NOT_STARTED: 'neutral',
};

/** "45 min", "2 h 5 min". */
export function lengthOf(from: string, to: string): string {
  const minutes = Math.max(0, Math.floor((Date.parse(to) - Date.parse(from)) / 60_000));
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

export function clockIn(timeZone: string | undefined, at: string): string {
  return new Intl.DateTimeFormat('en-PK', { timeZone, hour: 'numeric', minute: '2-digit' }).format(new Date(at)).toLowerCase();
}

/** The shop's date of an instant, as `YYYY-MM-DD`. */
export const dateIn = (timeZone: string | undefined, at: string): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(at));

export function stateText(person: StaffMember, now: string, timeZone: string | undefined): string {
  switch (person.state) {
    case 'NOT_STARTED':
      return 'Not started';
    case 'ENDED':
      return person.endedAt ? `Day ended ${clockIn(timeZone, person.endedAt)}` : 'Day ended';
    case 'SILENT':
      return `No position for ${lengthOf(person.last?.recordedAt ?? person.startedAt ?? now, now)}`;
    case 'WORKING': {
      if (!person.last) return 'Working, waiting for the first position';
      const ago = lengthOf(person.last.recordedAt, now);
      return ago === '0 min' ? 'Working, seen just now' : `Working, seen ${ago} ago`;
    }
  }
}

export const distanceText = (metres: number): string => (metres < 1000 ? `${metres} m` : `${(metres / 1000).toFixed(1)} km`);

const REASONS: Record<NonNullable<StaffVisit['noOrderReason']>, string> = {
  ENOUGH_STOCK: 'Enough stock',
  OWNER_ABSENT: 'Owner not present',
  SHOP_CLOSED: 'Shop closed',
  PAYMENT_ISSUE: 'Payment issue',
  PRICE_TOO_HIGH: 'Price too high',
  OTHER: 'Other',
};

export function visitText(visit: StaffVisit): string {
  const parts = [visit.checkOutAt ? lengthOf(visit.checkInAt, visit.checkOutAt) : 'Still there'];
  if (visit.noOrderReason) parts.push(`no order: ${visit.noOrderNote || REASONS[visit.noOrderReason]}`);
  if (visit.place === 'AWAY' && visit.distanceMetres !== null) parts.push(`${distanceText(visit.distanceMetres)} from the shop`);
  if (visit.place === 'NO_POSITION') parts.push('no position');
  return parts.join(', ');
}

/** The route as lines for the map, broken wherever nothing was recorded: a gap is never drawn over. */
export function routeLines({ sessions, points }: Pick<StaffDay, 'sessions' | 'points'>): [number, number][][] {
  const breaks = sessions.flatMap(({ startedAt, gaps }) => [startedAt, ...gaps.map(({ to }) => to)]).map(Date.parse);
  const lines = new Map<number, [number, number][]>();
  for (const { recordedAt, longitude, latitude } of points) {
    const part = breaks.filter((at) => at <= Date.parse(recordedAt)).length;
    lines.set(part, [...(lines.get(part) ?? []), [longitude, latitude]]);
  }
  return [...lines.values()].filter((line) => line.length > 1);
}

/** One person's day as pins: their shop visits, numbered in order, and the orders they took. */
export function pinsOfDay(day: StaffDay): MapPin[] {
  return [
    ...day.visits.flatMap(({ id, customer, position }, index) =>
      position ? [{ id, ...position, label: String(index + 1), title: customer.name, tone: 'violet' as const }] : [],
    ),
    ...day.orders.flatMap(({ id, number, customerName, position }) =>
      position ? [{ id, ...position, label: 'O', title: `${number}, ${customerName}`, tone: 'info' as const, beside: true }] : [],
    ),
  ];
}
