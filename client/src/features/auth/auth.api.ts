import { apiRequest } from '@/lib/api';

export type UserRole = 'ADMIN' | 'STAFF';

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface SetupPayload {
  name: string;
  email: string;
  password: string;
  businessName: string;
}

export interface ChangePasswordPayload {
  currentPassword: string;
  newPassword: string;
}

/** Query key for the session. Exported so mutations can invalidate it precisely. */
export const sessionQueryKey = ['session'] as const;

export const fetchSession = (signal?: AbortSignal) => apiRequest<AuthenticatedUser>('/auth/me', { signal });

export const fetchSetupStatus = (signal?: AbortSignal) =>
  apiRequest<{ setupRequired: boolean }>('/auth/setup', { signal });

export const login = (payload: LoginPayload) => apiRequest<AuthenticatedUser>('/auth/login', { method: 'POST', body: payload });

export const setup = (payload: SetupPayload) => apiRequest<AuthenticatedUser>('/auth/setup', { method: 'POST', body: payload });

export const logout = () => apiRequest<void>('/auth/logout', { method: 'POST' });

export const changePassword = (payload: ChangePasswordPayload) =>
  apiRequest<void>('/auth/change-password', { method: 'POST', body: payload });
