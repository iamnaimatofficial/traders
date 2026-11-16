import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { duplicateField, notFound, unprocessable } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import type { ListQuery } from '../../utils/query.js';
import type { CreatePaymentMethodInput, UpdatePaymentMethodInput } from './payment-method.schema.js';

/**
 * Payment-method administration.
 *
 * Methods are referenced by payments and expenses and are copied by name onto
 * each of them, so they are deactivated rather than deleted — the same rule
 * units follow. Deactivating keeps every past receipt readable while stopping
 * new ones being recorded against a method the shop no longer uses.
 *
 * The column that makes this table worth having is `isCash`. Every cash figure
 * in the application reads it, and nothing else decides whether money went
 * through the drawer.
 */

type Client = Prisma.TransactionClient | typeof prisma;

/**
 * The starting set, created at first-run setup and by the seed.
 *
 * Cash, Bank and Other are the three the application has always suggested
 * (`SUGGESTED_PAYMENT_METHODS` in `payment.schema.ts`), now as real rows.
 * JazzCash and Easypaisa are the mobile wallets most shops are paid by, and the
 * methods a wallet account in Bank accounts is reached by. Only `Cash` touches
 * the till; a bank transfer or a wallet payment does not, which is the
 * distinction the whole cash-in-hand figure rests on.
 *
 * A database set up before the wallets were added gets them from the
 * `bank_account_payment_method` migration.
 */
export const DEFAULT_PAYMENT_METHODS: readonly { name: string; isCash: boolean }[] = [
  { name: 'Cash', isCash: true },
  { name: 'Bank', isCash: false },
  { name: 'JazzCash', isCash: false },
  { name: 'Easypaisa', isCash: false },
  { name: 'Other', isCash: false },
];

const paymentMethodSelect = {
  id: true,
  name: true,
  isCash: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  _count: { select: { payments: true, expenses: true } },
} satisfies Prisma.PaymentMethodSelect;

type PaymentMethodRow = Prisma.PaymentMethodGetPayload<{ select: typeof paymentMethodSelect }>;

export interface PaymentMethodView {
  id: string;
  name: string;
  /** Whether money moved this way counts towards cash in hand. */
  isCash: boolean;
  active: boolean;
  /**
   * Payments and expenses recorded against this method, shown so an
   * administrator can see what un-ticking `isCash` would re-interpret before
   * they do it.
   */
  usageCount: number;
  createdAt: Date;
  updatedAt: Date;
}

function toView(row: PaymentMethodRow): PaymentMethodView {
  const { _count, ...rest } = row;
  return { ...rest, usageCount: _count.payments + _count.expenses };
}

/** Creates any of the standard methods that do not yet exist. Idempotent. */
export async function ensureDefaultPaymentMethods(client: Client = prisma): Promise<number> {
  const { count } = await client.paymentMethod.createMany({
    data: DEFAULT_PAYMENT_METHODS.map((method) => ({ name: method.name, isCash: method.isCash })),
    skipDuplicates: true,
  });
  return count;
}

/**
 * Looks a method up by name, ignoring case.
 *
 * This is how a payment or expense carrying only the free-text
 * `paymentMethod: "cash"` — an older client, or an import — still gets linked
 * to the right row.
 */
export async function findPaymentMethodByName(
  name: string,
  client: Client = prisma,
): Promise<{ id: string; name: string; isCash: boolean; active: boolean } | null> {
  return client.paymentMethod.findFirst({
    where: { name: { equals: name.trim(), mode: 'insensitive' } },
    select: { id: true, name: true, isCash: true, active: true },
  });
}

/**
 * Works out what to store on a payment or an expense.
 *
 * Returns both halves of the pair every money row carries: the foreign key that
 * cash figures read, and the name snapshotted beside it so renaming a method
 * later cannot rewrite what a past receipt said it was.
 *
 * Three cases, in order of how much the caller told us:
 *
 *  - an `id` was given (the current client): the row decides the name, so a
 *    method renamed between the form loading and the save still stores the
 *    right one. An unknown or retired id is refused rather than silently
 *    downgraded — the operator picked from a list, and if that list was stale
 *    they need to know.
 *  - only free text, and it matches a method by name ignoring case: linked, and
 *    the stored name is the row's canonical spelling, so "cash" becomes "Cash".
 *    This is what keeps an older client, an import or a scripted call correct.
 *  - free text matching nothing: stored as typed with no link. Deliberately not
 *    auto-created — reference rows are administered, not minted by whoever
 *    types fastest — and deliberately not refused, because rejecting it would
 *    break a client that has always been allowed to send any string. It simply
 *    does not count as cash until an administrator adds the method, which is
 *    the safe direction: understating the drawer is obvious at the next count,
 *    overstating it is not.
 */
export async function resolvePaymentMethod(
  input: { paymentMethod: string; paymentMethodId?: string },
  client: Client = prisma,
): Promise<{ paymentMethod: string; paymentMethodId: string | null }> {
  if (input.paymentMethodId) {
    const row = await client.paymentMethod.findUnique({
      where: { id: input.paymentMethodId },
      select: { id: true, name: true, active: true },
    });
    if (!row || !row.active) {
      throw unprocessable('That payment method is not available.', {
        fieldErrors: { paymentMethodId: ['Choose an active payment method.'] },
      });
    }
    return { paymentMethod: row.name, paymentMethodId: row.id };
  }

  const byName = await findPaymentMethodByName(input.paymentMethod, client);
  return byName
    ? { paymentMethod: byName.name, paymentMethodId: byName.id }
    : { paymentMethod: input.paymentMethod.trim(), paymentMethodId: null };
}

/**
 * The methods that count as cash, for the figures that sum over them.
 *
 * Returns ids *and* names: the id covers every row recorded since this table
 * existed, and the name covers the rest. `Payment.paymentMethodId` is nullable
 * for anything written before the backfill, so a cash total that matched on id
 * alone would quietly under-report a shop's older history.
 */
export async function cashMethods(
  client: Client = prisma,
): Promise<{ ids: string[]; names: string[] }> {
  const rows = await client.paymentMethod.findMany({
    where: { isCash: true },
    select: { id: true, name: true },
  });
  return { ids: rows.map((row) => row.id), names: rows.map((row) => row.name) };
}

/**
 * Rejects a name that already exists, ignoring case. The database's unique
 * constraint is case-sensitive, so "Cash" and "cash" would both pass it — and
 * two methods differing only in case is exactly the ambiguity this table was
 * introduced to remove.
 */
async function assertNameAvailable(name: string, excludeId?: string): Promise<void> {
  const clash = await prisma.paymentMethod.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, ...(excludeId ? { id: { not: excludeId } } : {}) },
    select: { id: true },
  });
  if (clash) throw duplicateField('name', 'A payment method with this name already exists.');
}

export async function listPaymentMethods(
  query: ListQuery,
): Promise<{ rows: PaymentMethodView[]; total: number }> {
  const where: Prisma.PaymentMethodWhereInput = {
    ...searchFilter(query.search, ['name']),
    ...activeFilter(query.status),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.paymentMethod.findMany({
      where,
      select: paymentMethodSelect,
      // Cash first, then alphabetical: the till method is the one an operator
      // reaches for most, and the list doubles as the picker's order.
      orderBy: [{ active: 'desc' }, { isCash: 'desc' }, { name: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.paymentMethod.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getPaymentMethod(id: string): Promise<PaymentMethodView> {
  const row = await prisma.paymentMethod.findUnique({ where: { id }, select: paymentMethodSelect });
  if (!row) throw notFound('That payment method was not found.');
  return toView(row);
}

export async function createPaymentMethod(input: CreatePaymentMethodInput): Promise<PaymentMethodView> {
  await assertNameAvailable(input.name);

  const row = await prisma.paymentMethod.create({
    data: { name: input.name, isCash: input.isCash, active: input.active },
    select: paymentMethodSelect,
  });

  logger.info({ paymentMethodId: row.id, isCash: row.isCash }, 'Payment method created');
  return toView(row);
}

export async function updatePaymentMethod(
  id: string,
  input: UpdatePaymentMethodInput,
): Promise<PaymentMethodView> {
  const existing = await prisma.paymentMethod.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound('That payment method was not found.');

  if (input.name) await assertNameAvailable(input.name, id);

  const row = await prisma.paymentMethod.update({
    where: { id },
    data: {
      ...(input.name === undefined ? {} : { name: input.name }),
      ...(input.isCash === undefined ? {} : { isCash: input.isCash }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: paymentMethodSelect,
  });

  // Worth logging the flag specifically: flipping it silently re-interprets
  // every payment and expense already recorded against this method, which is
  // the one change here with a retrospective effect on a reported figure.
  logger.info({ paymentMethodId: row.id, isCash: row.isCash }, 'Payment method updated');
  return toView(row);
}
