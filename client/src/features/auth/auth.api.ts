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
  /** The phone they sign in with, when they have one. */
  phone: string | null;
  /** Null for staff who sign in by phone and have no email address. */
  email: string | null;
  /** Their own picture. Absent for a user remembered from before there were pictures. */
  picturePath?: string | null;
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
  /**
   * Phone number or email address — one box for either.
   *
   * The server decides which column to look in from the presence of an `@`,
   * so the form does not ask the user to classify what they already know.
   */
  identifier: string;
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
