import type { RequestHandler } from 'express';
import { r2Usage } from '../modules/storage/r2-usage.js';

/**
 * Before the API's routes: lets this process know, from the database, whether this
 * month's allowance of R2 requests has been used up, so the answers that follow leave
 * the pictures kept in R2 out (see `offerPicture`).
 *
 * Costs one small read at most every 30 seconds while the allowance lasts, nothing at
 * all once it is used up, and nothing when R2 is not in use or the limit is switched
 * off. It never fails a request: if the database cannot be read, what was known stays.
 */
export const refreshStorageUsage: RequestHandler = (_request, _response, next) => {
  const usage = r2Usage();
  if (!usage) {
    next();
    return;
  }
  usage.refresh().then(
    () => next(),
    () => next(),
  );
};
