import { LedgerEntryType, Prisma } from '@prisma/client';
import type { RouteDay } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import { isPositive, optionalDecimalToString, decimalToString, toDecimal, toOptionalDecimal } from '../../utils/numeric.js';
import { refreshRecoveryFor } from '../recovery/status-cache.js';
import { getRecoveryStatuses } from '../recovery/status.store.js';
import { routeScopeFor } from '../roles/route-scope.js';
import { formatCustomerCode } from './customer.code.js';
import type {
  CreateCustomerInput,
  CustomerStatsQuery,
  ListCustomersQuery,
  UpdateCustomerInput,
} from './customer.schema.js';

/**
 * Customer master data.
 *
 * The opening balance is not merely a column: creating a customer with one also
 * writes an `OPENING_BALANCE` ledger transaction in the same database
 * transaction. That keeps the rule from the plan — every balance must be
 * reproducible from transaction history — true from the moment the record
 * exists, so Phase 5 can compute outstanding amounts without a data backfill.
 */

const customerSelect = {
  id: true,
  code: true,
  name: true,
  phone: true,
  address: true,
  addressAs: true,
  typeId: true,
  areaId: true,
  openingBalance: true,
  creditLimit: true,
  notes: true,
  active: true,
  whatsappOptOut: true,
  remindersPaused: true,
  remindersResumedAt: true,
  createdAt: true,
  updatedAt: true,
  type: { select: { id: true, name: true, active: true } },
  area: { select: { id: true, name: true, routeDay: true, active: true } },
} satisfies Prisma.CustomerSelect;

type CustomerRow = Prisma.CustomerGetPayload<{ select: typeof customerSelect }>;

export interface CustomerView {
  id: string;
  /** Human-readable customer number, e.g. `C-000123`. Issued on creation. */
  code: string;
  name: string;
  phone: string | null;
  address: string | null;
  /** How reminders address this customer, e.g. "Haji Sahib"; the name is used when empty. */
  addressAs: string | null;
  typeId: string;
  type: { id: string; name: string; active: boolean };
  /** The recovery round this customer sits on; null when no round covers them. */
  areaId: string | null;
  area: { id: string; name: string; routeDay: RouteDay; active: boolean } | null;
  /** Decimal columns are serialised as strings so no precision is lost in JSON. */
  openingBalance: string;
  creditLimit: string | null;
  notes: string | null;
  active: boolean;
  /** Asked not to be messaged automatically on WhatsApp. */
  whatsappOptOut: boolean;
  /** Payment reminders are paused by hand. */
  remindersPaused: boolean;
  /** When reminders were last resumed for a customer who needed a visit; null otherwise. */
  remindersResumedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: CustomerRow): CustomerView {
  return {
    ...row,
    openingBalance: decimalToString(row.openingBalance),
    creditLimit: optionalDecimalToString(row.creditLimit),
  };
}

/**
 * Confirms the customer type exists and, when the caller is choosing it, that it
 * is still active. An inactive type may be kept on an existing customer but
 * cannot be newly assigned.
 */
async function assertAssignableType(
  client: Prisma.TransactionClient | typeof prisma,
  typeId: string,
): Promise<void> {
  const type = await client.customerType.findUnique({ where: { id: typeId }, select: { id: true, active: true } });
  if (!type || !type.active) {
    throw unprocessable('The selected customer type is not available.', {
      fieldErrors: { typeId: ['Choose an active customer type.'] },
    });
  }
}

/**
 * An inactive area may remain on an existing customer but cannot be newly
 * assigned — the same rule the customer type follows.
 */
async function assertAssignableArea(
  client: Prisma.TransactionClient | typeof prisma,
  areaId: string,
): Promise<void> {
  const area = await client.recoveryArea.findUnique({ where: { id: areaId }, select: { id: true, active: true } });
  if (!area || !area.active) {
    throw unprocessable('The selected area is not available.', {
      fieldErrors: { areaId: ['Choose an active area.'] },
    });
  }
}

/**
 * The actor, for the route confinement described in `route-scope.ts`.
 *
 * Passed in rather than read from a request: services never see an HTTP
 * request, and the rule has to hold for every caller.
 */
export type Actor = { id: string; permissions: string[] };

/**
 * Narrows a customer query to the actor's own rounds, when they have any.
 *
 * Applied as an extra `areaId` condition rather than by overwriting the
 * caller's filter, so a booker filtering by one of their own areas still gets
 * that area, and one asking for an area they do not work gets nothing rather
 * than somebody else's round.
 */
async function confineToRoutes(
  where: Prisma.CustomerWhereInput,
  actor: Actor,
): Promise<Prisma.CustomerWhereInput> {
  const scope = await routeScopeFor(actor);
  return scope ? { AND: [where, { areaId: { in: scope } }] } : where;
}

/**
 * The filters the customer list applies, with the actor's route confinement.
 *
 * One builder for the list and for the totals band over it, so a figure on a card
 * is a sum over the customers the table is paging through — and a booker's band
 * cannot count a customer on somebody else's round that their list hides.
 */
async function customerScope(
  query: Pick<ListCustomersQuery, 'search' | 'status' | 'typeId' | 'areaId'>,
  actor: Actor,
): Promise<Prisma.CustomerWhereInput> {
  return confineToRoutes(
    {
      // `code` is searchable because it is the handle printed on the invoice:
      // a customer ringing up quotes it, and the only useful thing to do with
      // it is type it into this box.
      ...searchFilter(query.search, ['code', 'name', 'phone', 'address']),
      ...activeFilter(query.status),
      ...(query.typeId === 'all' ? {} : { typeId: query.typeId }),
      ...(query.areaId === 'all' ? {} : query.areaId === 'none' ? { areaId: null } : { areaId: query.areaId }),
    },
    actor,
  );
}

export interface CustomerStats {
  customers: number;
  active: number;
  inactive: number;
  /** What the customers in scope owe, summed over those who owe anything. */
  receivable: string;
  /** How many of them owe something. */
  owing: number;
  /** Money held on account for customers who have paid ahead, as a positive figure. */
  advance: string;
  inAdvance: number;
  /** Customers with a credit limit set. The denominator for `overLimit`. */
  withLimit: number;
  /** Customers whose balance is above the limit they were given. */
  overLimit: number;
}

/**
 * The totals over the customer list.
 *
 * Balances are never stored; they are the sum of each customer's ledger, so this
 * groups the ledger by customer over the same scope the list uses and reads the
 * sign off each total. A customer with no ledger entries owes nothing and simply
 * has no row, which is why `overLimit` starts every limited customer at zero.
 */
export async function getCustomerStats(query: CustomerStatsQuery, actor: Actor): Promise<CustomerStats> {
  const where = await customerScope(query, actor);

  const [byActive, balances, limited] = await Promise.all([
    prisma.customer.groupBy({ by: ['active'], where, _count: { _all: true } }),
    prisma.customerTransaction.groupBy({ by: ['customerId'], where: { customer: where }, _sum: { amount: true } }),
    prisma.customer.findMany({
      where: { AND: [where, { creditLimit: { not: null } }] },
      select: { id: true, creditLimit: true },
    }),
  ]);

  const zero = new Prisma.Decimal(0);
  const count = (active: boolean) => byActive.find((group) => group.active === active)?._count._all ?? 0;

  let receivable = zero;
  let owing = 0;
  let advance = zero;
  let inAdvance = 0;
  const balanceOf = new Map<string, Prisma.Decimal>();

  for (const group of balances) {
    const balance = group._sum.amount ?? zero;
    balanceOf.set(group.customerId, balance);
    if (balance.gt(0)) {
      receivable = receivable.add(balance);
      owing += 1;
    } else if (balance.lt(0)) {
      advance = advance.add(balance.neg());
      inAdvance += 1;
    }
  }

  const overLimit = limited.filter((customer) => (balanceOf.get(customer.id) ?? zero).gt(customer.creditLimit ?? zero)).length;

  return {
    customers: count(true) + count(false),
    active: count(true),
    inactive: count(false),
    receivable: decimalToString(receivable),
    owing,
    advance: decimalToString(advance),
    inAdvance,
    withLimit: limited.length,
    overLimit,
  };
}

export async function listCustomers(
  query: ListCustomersQuery,
  actor: Actor,
): Promise<{ rows: CustomerView[]; total: number }> {
  const where = await customerScope(query, actor);

  const [rows, total] = await prisma.$transaction([
    prisma.customer.findMany({
      where,
      select: customerSelect,
      orderBy: [{ active: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.customer.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getCustomer(id: string, actor: Actor): Promise<CustomerView> {
  const row = await prisma.customer.findUnique({ where: { id }, select: customerSelect });
  if (!row) throw notFound('That customer was not found.');

  // "Not found" rather than "not allowed": a booker has no business learning
  // that a customer exists on somebody else's round, and the two answers must
  // be indistinguishable or the endpoint becomes a directory of the whole book.
  const scope = await routeScopeFor(actor);
  if (scope && (row.areaId === null || !scope.includes(row.areaId))) {
    throw notFound('That customer was not found.');
  }

  return toView(row);
}

/**
 * Refuses a write that would put a customer outside the actor's own rounds.
 *
 * Includes the unrouted case: a confined booker cannot create a customer on no
 * area at all, because that customer would immediately vanish from their own
 * list — a record they could make and then never see again.
 */
async function assertWithinRoutes(areaId: string | null, actor: Actor): Promise<void> {
  const scope = await routeScopeFor(actor);
  if (!scope) return;
  if (areaId !== null && scope.includes(areaId)) return;

  throw unprocessable('You can only keep customers on the area routes assigned to you.', {
    fieldErrors: { areaId: ['Choose one of your own area routes.'] },
  });
}

/**
 * Issues the next customer code, inside the caller’s transaction.
 *
 * The counter lives on Business and is incremented with the read, the same way
 * invoice numbers are issued, so two clerks saving a customer at the same
 * moment are handed different codes rather than racing for one. The unique
 * index on the column is the backstop, not the mechanism.
 */
async function nextCustomerCode(tx: Prisma.TransactionClient): Promise<string> {
  const business = await tx.business.findFirst({ select: { id: true }, orderBy: { createdAt: 'asc' } });
  if (!business) {
    throw unprocessable('Business settings have not been initialised. Complete first-run setup.');
  }
  const counter = await tx.business.update({
    where: { id: business.id },
    data: { nextCustomerNumber: { increment: 1 } },
    select: { nextCustomerNumber: true },
  });
  return formatCustomerCode(counter.nextCustomerNumber - 1);
}

export async function createCustomer(input: CreateCustomerInput, actor: Actor): Promise<CustomerView> {
  await assertWithinRoutes(input.areaId ?? null, actor);

  return prisma.$transaction(async (tx) => {
    await assertAssignableType(tx, input.typeId);
    if (input.areaId) await assertAssignableArea(tx, input.areaId);

    const customer = await tx.customer.create({
      data: {
        code: await nextCustomerCode(tx),
        name: input.name,
        phone: input.phone ?? null,
        address: input.address ?? null,
        addressAs: input.addressAs ?? null,
        typeId: input.typeId,
        areaId: input.areaId ?? null,
        openingBalance: toDecimal(input.openingBalance),
        creditLimit: toOptionalDecimal(input.creditLimit),
        notes: input.notes ?? null,
        active: input.active,
        whatsappOptOut: input.whatsappOptOut ?? false,
      },
      select: customerSelect,
    });

    if (isPositive(input.openingBalance)) {
      // Positive means the customer owes the business, matching the ledger sign
      // convention used by invoices (+) and payments (−).
      await tx.customerTransaction.create({
        data: {
          customerId: customer.id,
          type: LedgerEntryType.OPENING_BALANCE,
          amount: toDecimal(input.openingBalance),
          referenceType: 'CUSTOMER',
          referenceId: customer.id,
          notes: 'Opening balance',
          createdById: actor.id,
        },
      });
    }

    logger.info({ customerId: customer.id, openingBalance: input.openingBalance }, 'Customer created');
    return toView(customer);
  });
}

export async function updateCustomer(
  id: string,
  input: UpdateCustomerInput,
  actor: Actor,
): Promise<CustomerView> {
  const existing = await prisma.customer.findUnique({
    where: { id },
    select: { id: true, typeId: true, areaId: true },
  });
  if (!existing) throw notFound('That customer was not found.');

  // Both ends of the edit are checked. The customer has to be on one of the
  // actor's rounds to begin with — hidden as "not found", the same answer the
  // detail route gives — and cannot be moved off them, which would otherwise
  // let a booker quietly hand somebody else's round a customer, or lose one.
  const scope = await routeScopeFor(actor);
  if (scope && (existing.areaId === null || !scope.includes(existing.areaId))) {
    throw notFound('That customer was not found.');
  }
  if (input.areaId !== undefined) {
    await assertWithinRoutes(input.areaId, actor);
  }

  // Only re-check when the type is actually changing, so a customer whose type
  // was later deactivated can still be edited in every other respect.
  if (input.typeId && input.typeId !== existing.typeId) {
    await assertAssignableType(prisma, input.typeId);
  }

  // Same rule for the area, and clearing it (null) is always allowed —
  // taking a customer off a deactivated round must never be blocked.
  if (input.areaId && input.areaId !== existing.areaId) {
    await assertAssignableArea(prisma, input.areaId);
  }

  const row = await prisma.customer.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.phone === undefined ? {} : { phone: input.phone }),
      ...(input.address === undefined ? {} : { address: input.address }),
      ...(input.addressAs === undefined ? {} : { addressAs: input.addressAs }),
      ...(input.typeId === undefined ? {} : { typeId: input.typeId }),
      ...(input.areaId === undefined ? {} : { areaId: input.areaId }),
      ...(input.creditLimit === undefined ? {} : { creditLimit: toOptionalDecimal(input.creditLimit) }),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
      ...(input.active === undefined ? {} : { active: input.active }),
      ...(input.whatsappOptOut === undefined ? {} : { whatsappOptOut: input.whatsappOptOut }),
    },
    select: customerSelect,
  });

  logger.info({ customerId: row.id, by: actor.id }, 'Customer updated');
  return toView(row);
}

export interface ReminderPauseView {
  remindersPaused: boolean;
  remindersResumedAt: Date | null;
}

/**
 * Pauses or resumes a customer's payment reminders.
 *
 * Resuming a customer who needs a visit stamps `remindersResumedAt`, which starts
 * a fresh, shorter ladder from today; for anyone else it only lifts the pause. The
 * status is read before the write, since the write changes what it says. The
 * status cache is refreshed for the customer straight away so lists agree.
 *
 * A customer on somebody else's round is "not found", as everywhere else.
 */
export async function setRemindersPaused(id: string, paused: boolean, actor: Actor): Promise<ReminderPauseView> {
  const existing = await prisma.customer.findUnique({ where: { id }, select: { areaId: true } });
  const scope = await routeScopeFor(actor);
  if (!existing || (scope && (existing.areaId === null || !scope.includes(existing.areaId)))) {
    throw notFound('That customer was not found.');
  }

  const now = new Date();
  const status = paused ? undefined : (await getRecoveryStatuses({ customerIds: [id], now })).get(id);
  const row = await prisma.customer.update({
    where: { id },
    data: {
      remindersPaused: paused,
      ...(status?.status === 'NEEDS_VISIT' ? { remindersResumedAt: now } : {}),
    },
    select: { remindersPaused: true, remindersResumedAt: true },
  });
  await refreshRecoveryFor([id], now);

  logger.info({ customerId: id, paused, by: actor.id }, paused ? 'Customer reminders paused' : 'Customer reminders resumed');
  return row;
}
