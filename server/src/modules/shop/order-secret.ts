import { createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../../config/env.js';

/**
 * What opens an online order: whoever holds it placed the order, or was given its link.
 *
 * Worked out from the order's id and this server's own secret rather than stored, so a
 * copy of the database opens nothing, and an order sent twice can be answered with the
 * same one. Changing JWT_SECRET closes every link; the number and phone still work.
 */
const sign = (bookingId: string) => createHmac('sha256', env.JWT_SECRET).update(`shop-order:${bookingId}`).digest();

export const orderSecret = (bookingId: string): string => sign(bookingId).toString('base64url');

export function secretOpens(bookingId: string, secret: string): boolean {
  const given = Buffer.from(secret, 'base64url');
  const right = sign(bookingId);
  return given.length === right.length && timingSafeEqual(given, right);
}
