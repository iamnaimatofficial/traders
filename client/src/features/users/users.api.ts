import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';
import type { UserRole } from '@/features/auth/auth.api';

export interface ManagedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  active: boolean;
  lastLoginAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface UsersQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  role: UserRole | 'all';
  page: number;
  pageSize: number;
}

export interface CreateUserPayload {
  name: string;
  email: string;
  password: string;
  role: UserRole;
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
