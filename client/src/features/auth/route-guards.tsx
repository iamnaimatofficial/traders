import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ErrorState, ForbiddenState } from '@/components/ui/states';
import { WorkspaceLoader, WorkspaceScreen } from '@/components/ui/workspace-loader';
import { useSession } from './session';
import type { Permission } from './permissions';

/**
 * Route guards.
 *
 * These decide what a user *sees*. They are not the security boundary — every
 * protected endpoint independently authenticates and authorises the request, so
 * a user who reaches a page they should not have gets an empty screen and a 403
 * from the API rather than data.
 */

export function RequireAuth() {
  const { status, error, refresh } = useSession();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <WorkspaceScreen>
        <WorkspaceLoader label="Opening your workspace…" />
      </WorkspaceScreen>
    );
  }

  if (status === 'error') {
    // The server is unreachable or failing. Signing the user out here would
    // discard a session that is probably still valid, so offer a retry instead.
    return (
      <WorkspaceScreen>
        <ErrorState
          title="Cannot reach the server"
          message={error?.message ?? 'The application could not verify your session.'}
          onRetry={() => void refresh()}
        />
      </WorkspaceScreen>
    );
  }

  if (status === 'anonymous') {
    // `state.from` lets the login screen return the user where they were headed.
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return <Outlet />;
}

/**
 * Nested inside `RequireAuth`; renders a clear message rather than redirecting.
 *
 * Gates on what the user may do, never on which role they hold — a business
 * that renames Administrator, or grants settings to a role of its own, keeps
 * working without this file being told.
 */
export function RequirePermission({ anyOf }: { anyOf: Permission[] }) {
  const { can } = useSession();
  return can(...anyOf) ? <Outlet /> : <ForbiddenState />;
}

/** Keeps a signed-in user away from the login and setup screens. */
export function RedirectIfAuthenticated() {
  const { status } = useSession();

  if (status === 'loading') {
    return (
      <WorkspaceScreen>
        <WorkspaceLoader label="Checking your session…" />
      </WorkspaceScreen>
    );
  }

  return status === 'authenticated' ? <Navigate to="/" replace /> : <Outlet />;
}
