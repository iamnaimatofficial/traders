import { apiRequest } from '@/lib/api';
import type { BookingState } from '@/features/bookings/bookings.api';

/** Where the order bookers are during their working day, for whoever may see it. */

export type StaffState = 'NOT_STARTED' | 'WORKING' | 'SILENT' | 'ENDED';

export interface Place {
  latitude: number;
  longitude: number;
}

export interface StaffMember {
  userId: string;
  name: string;
  /** SILENT: a day is open, but their phone has not been heard from for over 10 minutes. */
  state: StaffState;
  startedAt: string | null;
  endedAt: string | null;
  last:
    | (Place & {
        accuracy: number;
        recordedAt: string;
        battery: number | null;
        /** Android said another app supplied this position. */
        mocked: boolean;
      })
    | null;
  orders: number;
  total: string;
  cashReceived: string;
  visits: number;
  visiting: { customerName: string; since: string } | null;
}

export interface StaffBoard {
  /** The shop's day, as `YYYY-MM-DD`. */
  date: string;
  /** Ages are counted from this, never from a clock on this computer that may be wrong. */
  serverTime: string;
  totals: { working: number; orders: number; total: string; cashReceived: string; visits: number };
  staff: StaffMember[];
}

export interface StaffVisit {
  id: string;
  customer: { id: string; name: string };
  checkInAt: string;
  checkOutAt: string | null;
  place: 'AT_SHOP' | 'AWAY' | 'NO_SAVED_LOCATION' | 'NO_POSITION' | 'NOT_ON_ROUTE';
  distanceMetres: number | null;
  noOrderReason: 'ENOUGH_STOCK' | 'OWNER_ABSENT' | 'SHOP_CLOSED' | 'PAYMENT_ISSUE' | 'PRICE_TOO_HIGH' | 'OTHER' | null;
  noOrderNote: string | null;
  position: Place | null;
}

export interface StaffOrder {
  id: string;
  number: string;
  customerName: string;
  total: string;
  state: BookingState;
  bookedAt: string;
  position: Place | null;
}

export interface StaffDay {
  userId: string;
  name: string;
  date: string;
  distanceMetres: number;
  sessions: { id: string; startedAt: string; endedAt: string | null; gaps: { from: string; to: string }[] }[];
  points: (Place & { recordedAt: string })[];
  visits: StaffVisit[];
  orders: StaffOrder[];
}

export const staffBoardQueryKey = ['staff-map'] as const;
export const staffDayQueryKey = (userId: string, date: string) => ['staff-map', userId, date] as const;

export const fetchStaffBoard = (signal?: AbortSignal) => apiRequest<StaffBoard>('/gps/staff', { signal });
export const fetchStaffDay = (userId: string, date: string, signal?: AbortSignal) =>
  apiRequest<StaffDay>(`/gps/staff/${userId}/day`, { signal, query: { date } });
