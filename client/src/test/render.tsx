import type { ReactElement, ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import { render } from '@testing-library/react';
import type { RenderOptions, RenderResult } from '@testing-library/react';
import { SessionProvider } from '@/features/auth/session-provider';
import { sessionQueryKey } from '@/features/auth/auth.api';
import type { AuthenticatedUser } from '@/features/auth/auth.api';

/**
 * Test render helper.
 *
 * Wires the same providers the real app uses, with retries disabled so a failed
 * query surfaces immediately instead of after a back-off. Each call gets a
 * fresh QueryClient so tests cannot leak cached data into one another.
 */
export function createTestQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0, staleTime: 0 },
      mutations: { retry: false },
    },
  });
}

export interface RenderWithProvidersOptions extends Omit<RenderOptions, 'wrapper'> {
  /** Where the page opens: a path, or a path with the state a navigation carried to it. */
  route?: string | { pathname: string; state?: unknown };
  queryClient?: QueryClient;
  /** Omit the session provider for components tested in isolation. */
  withSession?: boolean;
  /**
   * Pre-populates the session cache.
   *
   * Screens rendered behind `RequireAuth` can rely on a user being present from
   * their first render. Seeding here reproduces that, instead of every test
   * having to wait out a session round trip the real app has already completed.
   */
  user?: AuthenticatedUser;
}

export function renderWithProviders(
  ui: ReactElement,
  {
    route = '/',
    queryClient = createTestQueryClient(),
    withSession = true,
    user,
    ...options
  }: RenderWithProvidersOptions = {},
): RenderResult & { queryClient: QueryClient } {
  if (user) queryClient.setQueryData(sessionQueryKey, user);

  function Wrapper({ children }: { children: ReactNode }) {
    const routed = <MemoryRouter initialEntries={[route]}>{children}</MemoryRouter>;
    return (
      <QueryClientProvider client={queryClient}>
        {withSession ? <SessionProvider>{routed}</SessionProvider> : routed}
      </QueryClientProvider>
    );
  }

  return { ...render(ui, { wrapper: Wrapper, ...options }), queryClient };
}
