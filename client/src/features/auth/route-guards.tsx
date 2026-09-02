import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { ErrorState, ForbiddenState, LoadingState } from '@/components/ui/states';
import { useSession } from './session';
import type { UserRole } from './auth.api';

/**
 * Route guards.
 *
 * These decide what a user *sees*. They are not the security boundary — every
 * protected endpoint independently authenticates and authorises the request, so
 * a user who reaches a page they should not have gets an empty screen and a 403
 * from the API rather than data.
 */

/** Full-screen state used while the session is being established. */
function Splash({ children }: { children: React.ReactNode }) {
  return <div className="grid min-h-screen place-items-center bg-background">{children}</div>;
}

export function RequireAuth() {
  const { status, error, refresh } = useSession();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <Splash>
        <LoadingState label="Opening your workspace…" />
      </Splash>
    );
  }

  if (status === 'error') {
    // The server is unreachable or failing. Signing the user out here would
    // discard a session that is probably still valid, so offer a retry instead.
    return (
      <Splash>
        <ErrorState
          title="Cannot reach the server"
          message={error?.message ?? 'The application could not verify your session.'}
          onRetry={() => void refresh()}
        />
      </Splash>
    );
  }

  if (status === 'anonymous') {
    // `state.from` lets the login screen return the user where they were headed.
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return <Outlet />;
}

/** Nested inside `RequireAuth`; renders a clear message rather than redirecting. */
export function RequireRole({ roles }: { roles: UserRole[] }) {
  const { hasRole } = useSession();
  return hasRole(...roles) ? <Outlet /> : <ForbiddenState />;
}

/** Keeps a signed-in user away from the login and setup screens. */
export function RedirectIfAuthenticated() {
  const { status } = useSession();

  if (status === 'loading') {
    return (
      <Splash>
        <LoadingState label="Checking your session…" />
      </Splash>
    );
  }

  return status === 'authenticated' ? <Navigate to="/" replace /> : <Outlet />;
}
