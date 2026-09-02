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

/**
 * Sends a generated document.
 *
 * `inline` decides whether the browser shows the file or saves it — an invoice
 * is usually previewed and printed, a spreadsheet is always saved. The filename
 * is sent both plainly and RFC 5987-encoded so non-ASCII names survive.
 *
 * `Content-Length` is set explicitly: without it the download has no progress
 * bar, and a connection dropped mid-transfer looks like a complete file.
 */
export function sendDocument(
  res: Response,
  body: Buffer,
  options: { filename: string; contentType: string; inline?: boolean },
): Response {
  const disposition = options.inline ? 'inline' : 'attachment';
  const ascii = options.filename.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '');

  res.setHeader('Content-Type', options.contentType);
  res.setHeader('Content-Length', body.byteLength);
  res.setHeader(
    'Content-Disposition',
    `${disposition}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(options.filename)}`,
  );
  // Generated from live data: a cached copy would show yesterday's figures.
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).send(body);
}

export const CONTENT_TYPES = {
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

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
