import type { Request } from 'express';
import { hasPermission } from '../../middleware/authenticate.js';
import { PERMISSIONS } from './permissions.js';

/**
 * What goods cost, and what is made on them, goes only to those who may see it.
 *
 * Decided here, on the way out, because a figure the server sends is on the
 * phone whether or not a screen draws it: in the network log, and in the copy
 * kept for working offline.
 */
export function seesCosts(req: Request): boolean {
  return hasPermission(req, PERMISSIONS.COSTS_VIEW);
}

/** The same object without the named fields, so they are not sent at all. */
export function omit<T extends object, K extends keyof T>(value: T, ...keys: K[]): Omit<T, K> {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}
