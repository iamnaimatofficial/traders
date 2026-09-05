import { LedgerEntryType } from '@prisma/client';
import type { Prisma, RouteDay } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { notFound, unprocessable } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import { isPositive, optionalDecimalToString, decimalToString, toDecimal, toOptionalDecimal } from '../../utils/numeric.js';
import type { CreateCustomerInput, ListCustomersQuery, UpdateCustomerInput } from './customer.schema.js';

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
  name: true,
  phone: true,
  address: true,
  typeId: true,
  areaId: true,
  openingBalance: true,
  creditLimit: true,
  notes: true,
  active: true,
  createdAt: true,
  updatedAt: true,
  type: { select: { id: true, name: true, active: true } },
  area: { select: { id: true, name: true, routeDay: true, active: true } },
} satisfies Prisma.CustomerSelect;

type CustomerRow = Prisma.CustomerGetPayload<{ select: typeof customerSelect }>;

export interface CustomerView {
  id: string;
  name: string;
  phone: string | null;
  address: string | null;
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

export async function listCustomers(query: ListCustomersQuery): Promise<{ rows: CustomerView[]; total: number }> {
  const where: Prisma.CustomerWhereInput = {
    ...searchFilter(query.search, ['name', 'phone', 'address']),
    ...activeFilter(query.status),
    ...(query.typeId === 'all' ? {} : { typeId: query.typeId }),
    ...(query.areaId === 'all' ? {} : query.areaId === 'none' ? { areaId: null } : { areaId: query.areaId }),
  };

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

export async function getCustomer(id: string): Promise<CustomerView> {
  const row = await prisma.customer.findUnique({ where: { id }, select: customerSelect });
  if (!row) throw notFound('That customer was not found.');
  return toView(row);
}

export async function createCustomer(input: CreateCustomerInput, actorId: string): Promise<CustomerView> {
  return prisma.$transaction(async (tx) => {
    await assertAssignableType(tx, input.typeId);
    if (input.areaId) await assertAssignableArea(tx, input.areaId);

    const customer = await tx.customer.create({
      data: {
        name: input.name,
        phone: input.phone ?? null,
        address: input.address ?? null,
        typeId: input.typeId,
        areaId: input.areaId ?? null,
        openingBalance: toDecimal(input.openingBalance),
        creditLimit: toOptionalDecimal(input.creditLimit),
        notes: input.notes ?? null,
        active: input.active,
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
          createdById: actorId,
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
  actorId: string,
): Promise<CustomerView> {
  const existing = await prisma.customer.findUnique({
    where: { id },
    select: { id: true, typeId: true, areaId: true },
  });
  if (!existing) throw notFound('That customer was not found.');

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
      ...(input.typeId === undefined ? {} : { typeId: input.typeId }),
      ...(input.areaId === undefined ? {} : { areaId: input.areaId }),
      ...(input.creditLimit === undefined ? {} : { creditLimit: toOptionalDecimal(input.creditLimit) }),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: customerSelect,
  });

  logger.info({ customerId: row.id, by: actorId }, 'Customer updated');
  return toView(row);
}
