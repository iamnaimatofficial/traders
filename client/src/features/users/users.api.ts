import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';
import type { RouteDay } from '@/features/recovery/recovery.api';

/** The area route a user works. Named the same way the recovery screens name it. */
export interface AssignedRoute {
  id: string;
  name: string;
  routeDay: RouteDay;
  active: boolean;
}

export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  roleId: string;
  role: { id: string; slug: string; name: string; active: boolean };
  /**
   * True when this user's role can book orders.
   *
   * Decided by the server from the role's permissions, not by its name, so the
   * editor shows the route section for any role a business gives order-booking
   * to — including one it invented and named something else entirely.
   */
  canBookOrders: boolean;
  /** Empty unless they can book orders. */
  routes: AssignedRoute[];
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UsersQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  roleId: string | 'all';
  page: number;
  pageSize: number;
}

export interface CreateUserPayload {
  name: string;
  email: string;
  password: string;
  roleId: string;
  /** Area routes to assign. Only accepted for a role that can book orders. */
  routeIds: string[];
  active: boolean;
}

export type UpdateUserPayload = Partial<Omit<CreateUserPayload, 'password'>> & { password?: string };

export const usersQueryKey = (query?: Partial<UsersQuery>) => ['users', query ?? {}] as const;

export const fetchUsers = (query: UsersQuery, signal?: AbortSignal): Promise<Paginated<ManagedUser>> =>
  apiList<ManagedUser>('/users', { signal, query: { ...query } });

export const createUser = (payload: CreateUserPayload) =>
  apiRequest<ManagedUser>('/users', { method: 'POST', body: payload });

export const updateUser = (id: string, payload: UpdateUserPayload) =>
  apiRequest<ManagedUser>(`/users/${id}`, { method: 'PATCH', body: payload });
