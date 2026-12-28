import { apiRequest } from '@/lib/api';
import type { AuthenticatedUser } from '@/features/auth/auth.api';

export interface WorkTotal {
  count: number;
  total: string;
}

export type WorkKind = 'sale' | 'payment' | 'order' | 'visit' | 'expense';

export interface WorkEntry {
  id: string;
  kind: WorkKind;
  at: string;
  title: string;
  detail: string | null;
  amount: string | null;
}

export interface Profile {
  person: {
    id: string;
    name: string;
    roleName: string;
    phone: string | null;
    email: string | null;
    joiningDate: string;
    lastLoginAt: string | null;
    picturePath: string | null;
  };
  from: string;
  to: string;
  /** Null for a kind of record the person looking may not see. */
  sales: WorkTotal | null;
  received: WorkTotal | null;
  orders: WorkTotal | null;
  visits: number | null;
  expenses: WorkTotal | null;
  recent: WorkEntry[];
  /** Whether their day on the map may be shown. */
  map: boolean;
}

export const profileQueryKey = (id: string, from: string, to: string) => ['profile', id, from, to] as const;

export const fetchProfile = (id: string, range: { from: string; to: string }, signal?: AbortSignal) =>
  apiRequest<Profile>(`/profile/${id}`, { signal, query: range });

export function uploadOwnPicture(file: File) {
  const body = new FormData();
  body.append('picture', file);
  return apiRequest<AuthenticatedUser>('/profile/picture', { method: 'POST', body });
}

export const removeOwnPicture = () => apiRequest<AuthenticatedUser>('/profile/picture', { method: 'DELETE' });
