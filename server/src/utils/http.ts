import type { NextFunction, Request, RequestHandler, Response } from 'express';

/**
 * Shared HTTP conventions.
 *
 * Every successful response is `{ data, meta? }` and every failure is
 * `{ error: { code, message, details? } }`. The client's API layer relies on
 * exactly this contract, so responses are built here rather than inline.
 */

export interface PaginationMeta {
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

export interface SuccessBody<T> {
  data: T;
  meta?: PaginationMeta;
}

export function ok<T>(res: Response, data: T, meta?: PaginationMeta): Response {
  const body: SuccessBody<T> = meta ? { data, meta } : { data };
  return res.status(200).json(body);
}

export function created<T>(res: Response, data: T): Response {
  return res.status(201).json({ data } satisfies SuccessBody<T>);
}

export function noContent(res: Response): Response {
  return res.status(204).end();
}

export function paginationMeta(total: number, page: number, pageSize: number): PaginationMeta {
  return { total, page, pageSize, pageCount: pageSize > 0 ? Math.ceil(total / pageSize) : 0 };
}

/**
 * Wraps an async handler so a rejected promise reaches the error middleware.
 * Express 4 does not await handlers; without this an async throw becomes an
 * unhandled rejection and the request hangs.
 */
export function asyncHandler(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<unknown>,
): RequestHandler {
  return (req, res, next) => {
    handler(req, res, next).catch(next);
  };
}
