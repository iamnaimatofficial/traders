import type { core } from 'zod';

/**
 * The wording Zod 3 let a field carry for a value that is absent or of the
 * wrong kind (`required_error`, `invalid_type_error`).
 *
 * Zod 4 has a single `error` option for both, so these keep the two cases
 * apart: an absent value (`undefined`) is told one thing, anything else of the
 * wrong type another. Returning `undefined` hands the case back to Zod's own
 * message, as before.
 */
type Issue = core.$ZodRawIssue;

/** What a field says when it is left out altogether. */
export const whenMissing = (message: string) => ({
  error: (issue: Issue): string | undefined => (issue.input === undefined ? message : undefined),
});

/** What a field says when something of the wrong type arrives. */
export const whenWrongType = (message: string) => ({
  error: (issue: Issue): string | undefined => (issue.input === undefined ? undefined : message),
});
