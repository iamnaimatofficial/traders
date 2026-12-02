import type { Prisma } from '@prisma/client';
import { PERMISSIONS } from './permissions.js';

/**
 * Who counts as an order booker: an active user whose active role can book
 * orders.
 *
 * One definition for every place that names a booker — the booker credited with
 * a sale, the booker who received a payment — so the two cannot drift apart. As a
 * `where` it is also one statement: Prisma turns the role and permission
 * conditions into subqueries of the same query, where selecting the role and
 * its permissions to test them would load each with a round trip of its own.
 */
export const ORDER_BOOKER = {
  active: true,
  role: { active: true, permissions: { some: { permission: PERMISSIONS.ORDERS_BOOK } } },
} satisfies Prisma.UserWhereInput;
