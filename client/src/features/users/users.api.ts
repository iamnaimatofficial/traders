import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';
import type { RouteDay } from '@/features/recovery/recovery.api';
import type { SalaryType } from './pay';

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
  /** Normalised digits. One of the two identifiers they can sign in with. */
  phone: string | null;
  /** Contact only — not an identifier, and not unique. */
  secondaryPhone: string | null;
  email: string | null;
  address: string | null;
  /** Canonical `#####-#######-#`. */
  cnic: string | null;
  /** ISO date. */
  joiningDate: string;
  salaryType: SalaryType;
  /** Decimal string. Zero when `salaryType` is COMMISSION. */
  salary: string;
  /** Percentage of sales. Zero when `salaryType` is FIXED, as is the next. */
  commissionRate: string;
  /** Percentage of the money recovered on credit they sold. */
  recoveryRate: string;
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
  /** Required: between the two identifiers, one has to be guaranteed. */
  phone: string;
  secondaryPhone: string | null;
  email: string | null;
  address: string | null;
  cnic: string | null;
  /** ISO date. Omitted means today. */
  joiningDate?: string;
  salaryType: SalaryType;
  salary: string;
  commissionRate: string;
  recoveryRate: string;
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
