import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';
import { PERMISSIONS } from '@/features/auth/permissions';

/**
 * Roles.
 *
 * A role is a named set of permissions, stored in the database rather than
 * compiled in. The server owns the catalogue of permissions that exist; this
 * module only carries them back and forth.
 */

export interface Role {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  /** Seeded with the system; cannot be deleted or deactivated. */
  system: boolean;
  active: boolean;
  permissions: string[];
  /** How many users hold it — shown so an administrator can judge the impact of a change. */
  userCount: number;
  /** True for Administrator, whose grants are fixed at everything. */
  permissionsLocked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PermissionDescriptor {
  key: string;
  label: string;
  description: string;
}

export interface PermissionGroup {
  group: string;
  permissions: PermissionDescriptor[];
}

export interface RolesQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  page: number;
  pageSize: number;
}

export interface CreateRolePayload {
  name: string;
  description: string | null;
  permissions: string[];
  active: boolean;
}

export type UpdateRolePayload = Partial<CreateRolePayload>;

/**
 * Whether a role can book orders.
 *
 * Asked of its permissions, never of its name: a business may call its field
 * role anything, and `orders.book` is what the server actually keys the route
 * assignment and the invoice credit off.
 */
export function roleBooksOrders(role: Pick<Role, 'permissions'>): boolean {
  return role.permissions.includes(PERMISSIONS.ORDERS_BOOK);
}

export const rolesQueryKey = (query?: Partial<RolesQuery>) => ['roles', query ?? {}] as const;
export const permissionCatalogueQueryKey = ['roles', 'permission-catalogue'] as const;

export const fetchRoles = (query: RolesQuery, signal?: AbortSignal): Promise<Paginated<Role>> =>
  apiList<Role>('/roles', { signal, query: { ...query } });

export const fetchPermissionCatalogue = (signal?: AbortSignal) =>
  apiRequest<PermissionGroup[]>('/roles/permissions', { signal });

export const createRole = (payload: CreateRolePayload) =>
  apiRequest<Role>('/roles', { method: 'POST', body: payload });

export const updateRole = (id: string, payload: UpdateRolePayload) =>
  apiRequest<Role>(`/roles/${id}`, { method: 'PATCH', body: payload });
