import { ROUTE_DAYS } from '@/features/recovery/recovery.api';
import type { RouteDay } from '@/features/recovery/recovery.api';

/** A round a new customer can be put on. */
export interface AreaChoice {
  id: string;
  name: string;
  /** The day of the week the round is walked. */
  routeDay?: RouteDay;
}

/** The day of the week a date falls on, as a round names it. */
export const routeDayOf = (date: Date): RouteDay => ROUTE_DAYS[(date.getDay() + 6) % 7] as RouteDay;

/**
 * The round a new customer starts on: the one the booker walks today.
 *
 * A booker walks a different round each day, so a shop they open is most likely
 * on the one in front of them. It is only where the choice starts: with two rounds
 * on the day, or none, nothing is chosen for them, and a wrong guess saved quietly
 * would be worse than one more tap. A booker with a single round is not asked at
 * all, and one with no rounds of their own has no "today" to go by.
 */
export function startingArea(areas: AreaChoice[], needsArea: boolean, today: Date = new Date()): string {
  if (!needsArea) return '';
  if (areas.length === 1) return areas[0]?.id ?? '';
  const walkedToday = areas.filter((area) => area.routeDay === routeDayOf(today));
  return walkedToday.length === 1 ? (walkedToday[0]?.id ?? '') : '';
}
