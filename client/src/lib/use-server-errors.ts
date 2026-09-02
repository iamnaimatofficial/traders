import { useCallback } from 'react';
import type { FieldValues, Path, UseFormSetError } from 'react-hook-form';
import { ApiError } from './api';

/**
 * Maps a server validation failure back onto the form that produced it.
 *
 * The server is the authority on validity, so its per-field messages are shown
 * against the same inputs the browser validated. Anything that does not match a
 * known field becomes a form-level message, which is what `formError` returns —
 * that way a rejection is never silently swallowed.
 */
export function useServerErrors<TValues extends FieldValues>(
  setError: UseFormSetError<TValues>,
  knownFields: readonly Path<TValues>[],
) {
  return useCallback(
    (error: unknown): string | null => {
      if (!(error instanceof ApiError)) {
        return error instanceof Error ? error.message : 'The request could not be completed. Please try again.';
      }

      const entries = Object.entries(error.fieldErrors);
      let matchedAny = false;

      for (const [field, messages] of entries) {
        const message = messages[0];
        if (!message) continue;
        if ((knownFields as readonly string[]).includes(field)) {
          matchedAny = true;
          setError(field as Path<TValues>, { type: 'server', message });
        }
      }

      // Every field message landed on an input, so the banner would be noise.
      return matchedAny && entries.length > 0 ? null : error.message;
    },
    [setError, knownFields],
  );
}
