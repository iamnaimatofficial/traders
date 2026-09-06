import { prisma } from '../../config/prisma.js';
import { PERMISSIONS } from './permissions.js';

/**
 * The area routes a user is confined to, or `null` for no confinement.
 *
 * An order booker walks a round. The customers on that round are the ones they
 * deal with, and the rest of the shop's customer book is not theirs to browse —
 * so a booker's customer list, and the challans they can pull, are limited to
 * the areas assigned to them.
 *
 * The predicate is deliberately the same one the invoice uses to decide who to
 * credit: the user can book orders **and** actually holds at least one route.
 * Two consequences follow, both wanted:
 *
 *  - a role that cannot book orders is never confined, whatever it is called;
 *  - a booker who has not been given a round yet is not confined either. They
 *    are not yet working one, and confining them to the empty set would leave
 *    them staring at a customer book with nothing in it and no way to tell why.
 *
 * Assigning a round is therefore the single deliberate act that narrows
 * somebody, and unassigning it is what widens them again. There is no separate
 * switch to get out of step with the assignment.
 */
export async function routeScopeFor(actor: {
  id: string;
  permissions: string[];
}): Promise<string[] | null> {
  if (!actor.permissions.includes(PERMISSIONS.ORDERS_BOOK)) return null;

  const routes = await prisma.userRoute.findMany({
    where: { userId: actor.id },
    select: { areaId: true },
  });

  return routes.length > 0 ? routes.map((route) => route.areaId) : null;
}
