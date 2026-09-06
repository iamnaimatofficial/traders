import { apiRequest } from '@/lib/api';

/** The role a user holds, as a record rather than a name the client can reason about. */
export interface SessionRole {
  id: string;
  /** Stable machine key. Survives a rename; still never used to decide access. */
  slug: string;
  /** What an administrator called it. Display only. */
  name: string;
}

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: SessionRole;
  /**
   * Everything this user may do, resolved from their role on the server.
   *
   * The interface asks what a user *can do*, never what they *are* — roles are
   * data now, so a business may rename Administrator or invent a Storekeeper,
   * and no screen should have to be told about either.
   */
  permissions: string[];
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
