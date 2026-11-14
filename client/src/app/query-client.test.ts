import { afterEach, describe, expect, it } from 'vitest';
import { createQueryClient } from './query-client';
import { ApiError } from '@/lib/api';
import { sessionQueryKey } from '@/features/auth/auth.api';
import { clearSessionEnd, takeSessionEnd } from '@/features/auth/session-expiry';
import { settingsSummaryQueryKey } from '@/features/settings/settings.api';
import { administrator } from '@/test/session';

/**
 * The app's single response to a lost session.
 *
 * Any request can be the one that discovers the session is gone — a background
 * refetch, a save, a window-focus poll — so this is handled once in the query
 * caches rather than in each screen. These tests pin the two halves that matter:
 * that a 401 mid-session signs the user out with a reason, and that the 401s
 * which are a normal answer do not.
 */

afterEach(() => {
  clearSessionEnd();
});

const signedIn = administrator({ id: 'u1', name: 'Owner', email: 'owner@naimat.test' });

/** Runs a query that fails with the given error and waits for it to settle. */
async function failWith(client: ReturnType<typeof createQueryClient>, error: unknown) {
  await client
    .fetchQuery({
      queryKey: ['some-screen'],
      queryFn: () => Promise.reject(error),
      retry: false,
    })
    .catch(() => {
      // The rejection is the point; the cache handler is what is under test.
    });
}

describe('createQueryClient session handling', () => {
  it('signs the user out when any request reports the session is gone', async () => {
    const client = createQueryClient();
    client.setQueryData(sessionQueryKey, signedIn);

    await failWith(client, new ApiError(401, 'INVALID_SESSION', 'Your session has expired. Please sign in again.'));

    // The route guards read this, so clearing it is what actually moves the user
    // to the sign-in screen.
    expect(client.getQueryData(sessionQueryKey)).toBeNull();
    expect(takeSessionEnd()).toEqual({
      reason: 'expired',
      message: 'Your session has expired. Please sign in again.',
    });
  });

  it('reports a failed mutation the same way', async () => {
    const client = createQueryClient();
    client.setQueryData(sessionQueryKey, signedIn);

    await client
      .getMutationCache()
      .build(client, { mutationFn: () => Promise.reject(new ApiError(401, 'INVALID_SESSION', 'gone')) })
      .execute(undefined)
      .catch(() => {
        // Expected.
      });

    expect(client.getQueryData(sessionQueryKey)).toBeNull();
    expect(takeSessionEnd()?.reason).toBe('expired');
  });

  it('ignores a 401 when nobody is signed in, so the sign-in screen stays quiet', async () => {
    // The session endpoint answers 401 for an anonymous visitor and the sign-in
    // form answers 401 for a wrong password. Announcing "your session ended" on
    // either would be a lie.
    const client = createQueryClient();

    await failWith(client, new ApiError(401, 'UNAUTHENTICATED', 'Email or password is incorrect.'));

    expect(takeSessionEnd()).toBeNull();
  });

  it('leaves other failures alone', async () => {
    const client = createQueryClient();
    client.setQueryData(sessionQueryKey, signedIn);

    await failWith(client, new ApiError(403, 'FORBIDDEN', 'You do not have permission.'));
    await failWith(client, new ApiError(500, 'INTERNAL_ERROR', 'Something went wrong.'));
    await failWith(client, new Error('boom'));

    // A permission failure or a server fault is not a reason to throw away a
    // working session.
    expect(client.getQueryData(sessionQueryKey)).toEqual(signedIn);
    expect(takeSessionEnd()).toBeNull();
  });
});

describe('createQueryClient settings counts', () => {
  it('marks the settings counts stale after a successful change', async () => {
    const client = createQueryClient();
    client.setQueryData(settingsSummaryQueryKey, { units: 12 });

    await client.getMutationCache().build(client, { mutationFn: () => Promise.resolve('saved') }).execute(undefined);

    // Stale rather than refetched: the counts are only asked for again while
    // Settings is on screen.
    expect(client.getQueryState(settingsSummaryQueryKey)?.isInvalidated).toBe(true);
  });
});
