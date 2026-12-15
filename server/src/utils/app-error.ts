/**
 * Application error model.
 *
 * Services throw `AppError` (or one of the named helpers) instead of writing to
 * the response, which keeps controllers thin and gives the error middleware a
 * single, predictable shape to translate into HTTP. `message` is written for
 * end users — it is rendered directly in the UI — so it must never leak
 * database internals, stack traces or identifiers the caller cannot see.
 */
export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHENTICATED'
  | 'INVALID_SESSION'
  | 'INVALID_CREDENTIALS'
  | 'ACCOUNT_INACTIVE'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'DUPLICATE_RECORD'
  | 'SETUP_ALREADY_COMPLETE'
  | 'UNPROCESSABLE'
  | 'RATE_LIMITED'
  /** The deployment cannot keep an uploaded file; the feature is off, not broken. */
  | 'STORAGE_READ_ONLY'
  /** Object storage did not answer or refused the request; the upload or removal did not happen. */
  | 'STORAGE_UNAVAILABLE'
  /** This month's allowance of requests to object storage is used up; it is not used again until next month. */
  | 'STORAGE_LIMIT_REACHED'
  /** The code expects a table or column the database does not have: migrations were not applied. */
  | 'DATABASE_OUT_OF_DATE'
  | 'PAYLOAD_TOO_LARGE'
  | 'INTERNAL_ERROR';

export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly details?: unknown;
  /** Marks errors that are safe to surface verbatim to the client. */
  readonly expected = true;

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    Error.captureStackTrace?.(this, AppError);
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, 'VALIDATION_ERROR', message, details);
export const unauthenticated = (message = 'Please sign in to continue.') => new AppError(401, 'UNAUTHENTICATED', message);
export const invalidSession = (message = 'Your session has expired. Please sign in again.') => new AppError(401, 'INVALID_SESSION', message);
export const forbidden = (message = 'You do not have permission to perform this action.') => new AppError(403, 'FORBIDDEN', message);
export const notFound = (message = 'The requested record was not found.') => new AppError(404, 'NOT_FOUND', message);
export const conflict = (message: string, code: ErrorCode = 'CONFLICT', details?: unknown) =>
  new AppError(409, code, message, details);

/**
 * A uniqueness violation attributed to the field that caused it, so the form
 * can highlight the input the user has to change instead of showing a banner.
 */
export const duplicateField = (field: string, message: string) =>
  new AppError(409, 'DUPLICATE_RECORD', message, { fieldErrors: { [field]: [message] } });
export const unprocessable = (message: string, details?: unknown) => new AppError(422, 'UNPROCESSABLE', message, details);
