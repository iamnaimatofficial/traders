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
 * A document delivered as JSON rather than as a file.
 *
 * `data` is the file's bytes, base64-encoded.
 */
export interface EncodedDocument {
  filename: string;
  contentType: string;
  data: string;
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
 *
 * `base64` exists because of download-manager extensions. IDM's "advanced
 * browser integration" hooks the network layer and claims any response whose
 * `Content-Type` is a file type it recognises — `application/pdf` among them.
 * It does this whether the request came from a navigation or from `fetch()`,
 * and whether the disposition is `attachment` or `inline`. The page is then
 * answered with `204 Intercepted by the IDM Advanced Integration` and an empty
 * body, while the extension re-requests the URL from its own process, where the
 * session cookie does not exist, and is refused. The user is left with a 0-byte
 * file and no error.
 *
 * Nothing the browser sends can opt out of that. What works is not looking like
 * a file: in base64 mode the bytes travel inside an ordinary JSON envelope, so
 * there is no file content type on the wire to match against, and the client
 * reassembles the blob itself. It costs about a third more bytes, which for a
 * one-page invoice is nothing against a download that silently does not work.
 */
export function sendDocument(
  res: Response,
  body: Buffer,
  options: { filename: string; contentType: string; inline?: boolean; base64?: boolean },
): Response {
  if (options.base64) {
    return ok<EncodedDocument>(res, {
      filename: options.filename,
      contentType: options.contentType,
      data: body.toString('base64'),
    });
  }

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
  csv: 'text/csv; charset=utf-8',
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
