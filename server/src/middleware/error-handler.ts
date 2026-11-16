import type { ErrorRequestHandler, RequestHandler } from 'express';
import { Prisma } from '@prisma/client';
import { MulterError } from 'multer';
import { ZodError } from 'zod';
import { AppError, type ErrorCode } from '../utils/app-error.js';
import { logger } from '../config/logger.js';
import { env } from '../config/env.js';

interface NormalisedError {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
  /** Unexpected errors are logged at error level and their text is not shown. */
  unexpected: boolean;
}

/** Turns a Zod issue list into `{ field: [messages] }` for form display. */
function fieldErrors(error: ZodError): Record<string, string[]> {
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = issue.path.join('.') || '_';
    (result[key] ??= []).push(issue.message);
  }
  return result;
}

function normalise(error: unknown): NormalisedError {
  if (error instanceof AppError) {
    return { status: error.status, code: error.code, message: error.message, details: error.details, unexpected: false };
  }

  if (error instanceof ZodError) {
    return {
      status: 422,
      code: 'VALIDATION_ERROR',
      message: 'Please correct the highlighted fields.',
      details: { fieldErrors: fieldErrors(error) },
      unexpected: false,
    };
  }

  if (error instanceof MulterError) {
    const tooLarge = error.code === 'LIMIT_FILE_SIZE';
    return {
      status: tooLarge ? 413 : 400,
      code: tooLarge ? 'PAYLOAD_TOO_LARGE' : 'VALIDATION_ERROR',
      message: tooLarge ? 'The uploaded file is too large.' : 'The uploaded file could not be accepted.',
      unexpected: false,
    };
  }

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    // Database constraint violations are translated to business language; the
    // raw Prisma message names tables and columns and must not reach the client.
    switch (error.code) {
      case 'P2002':
        return { status: 409, code: 'DUPLICATE_RECORD', message: 'A record with these details already exists.', unexpected: false };
      case 'P2003':
        return { status: 409, code: 'CONFLICT', message: 'This record is linked to other data and cannot be changed that way.', unexpected: false };
      case 'P2025':
        return { status: 404, code: 'NOT_FOUND', message: 'The requested record was not found.', unexpected: false };
      case 'P2021':
      case 'P2022':
        // A table or column the code expects is not there: the app was updated and its
        // migrations were not applied. Only whoever runs the app can fix that, and the
        // generic message would hide how, so it is said outright. Still logged as a failure.
        return {
          status: 503,
          code: 'DATABASE_OUT_OF_DATE',
          message:
            'The database is missing changes this version of the app needs. Run "npm run db:deploy" in the server folder, then restart the app.',
          unexpected: false,
        };
      default:
        break;
    }
  }

  if (error instanceof Prisma.PrismaClientValidationError && /Unknown (argument|field) `/.test(error.message)) {
    // The code names a field the generated database client has never heard of. The
    // compiler rules that out for code built against the current client, so in a running
    // app it means the app was updated and the client not rebuilt (nor, usually, the
    // database migrated). Said with the two commands that fix it; still logged.
    return {
      status: 503,
      code: 'DATABASE_OUT_OF_DATE',
      message:
        'The app was updated but its database setup was not. Run "npm run db:generate" and then "npm run db:deploy" in the server folder, then restart the app.',
      unexpected: false,
    };
  }

  if (error instanceof SyntaxError && 'body' in error) {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'The request body is not valid JSON.', unexpected: false };
  }

  return { status: 500, code: 'INTERNAL_ERROR', message: 'Something went wrong. Please try again.', unexpected: true };
}

export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', `No API route matches ${req.method} ${req.path}.`));
};

/**
 * Terminal error middleware. Every failure in the API funnels through here, so
 * it is the only place that decides status codes and client-visible wording.
 */
export const errorHandler: ErrorRequestHandler = (error, req, res, _next) => {
  const { status, code, message, details, unexpected } = normalise(error);

  if (unexpected) {
    logger.error({ err: error, method: req.method, path: req.path, userId: req.user?.id }, 'Unhandled request error');
  } else if (status >= 500) {
    logger.error({ err: error, method: req.method, path: req.path }, 'Request failed');
  } else {
    logger.debug({ code, status, method: req.method, path: req.path }, 'Request rejected');
  }

  if (res.headersSent) return;

  res.status(status).json({
    error: {
      code,
      message,
      ...(details === undefined ? {} : { details }),
      // The stack is a development aid only; production responses never carry it.
      ...(unexpected && !env.isProduction && error instanceof Error ? { debug: error.message } : {}),
    },
  });
};
