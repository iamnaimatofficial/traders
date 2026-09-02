import { LedgerEntryType } from '@prisma/client';
import type { Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { notFound } from '../../utils/app-error.js';
import { activeFilter, searchFilter, skipFor } from '../../utils/query.js';
import type { ListQuery } from '../../utils/query.js';
import { decimalToString, isPositive, toDecimal } from '../../utils/numeric.js';
import type { CreateSupplierInput, UpdateSupplierInput } from './supplier.schema.js';

/**
 * Supplier master data.
 *
 * As with customers, an opening balance is written as an `OPENING_BALANCE`
 * ledger transaction alongside the record, so the payable is auditable from the
 * moment it is captured. Phase 5 builds the ledger screens on top of these
 * entries; nothing here reads them.
 */

const supplierSelect = {
  id: true,
  companyName: true,
  contactPerson: true,
  phone: true,
  address: true,
  openingBalance: true,
  notes: true,
  active: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.SupplierSelect;

type SupplierRow = Prisma.SupplierGetPayload<{ select: typeof supplierSelect }>;

export interface SupplierView extends Omit<SupplierRow, 'openingBalance'> {
  openingBalance: string;
}

function toView(row: SupplierRow): SupplierView {
  return { ...row, openingBalance: decimalToString(row.openingBalance) };
}

export async function listSuppliers(query: ListQuery): Promise<{ rows: SupplierView[]; total: number }> {
  const where: Prisma.SupplierWhereInput = {
    ...searchFilter(query.search, ['companyName', 'contactPerson', 'phone']),
    ...activeFilter(query.status),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.supplier.findMany({
      where,
      select: supplierSelect,
      orderBy: [{ active: 'desc' }, { companyName: 'asc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.supplier.count({ where }),
  ]);

  return { rows: rows.map(toView), total };
}

export async function getSupplier(id: string): Promise<SupplierView> {
  const row = await prisma.supplier.findUnique({ where: { id }, select: supplierSelect });
  if (!row) throw notFound('That supplier was not found.');
  return toView(row);
}

export async function createSupplier(input: CreateSupplierInput, actorId: string): Promise<SupplierView> {
  return prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.create({
      data: {
        companyName: input.companyName,
        contactPerson: input.contactPerson ?? null,
        phone: input.phone ?? null,
        address: input.address ?? null,
        openingBalance: toDecimal(input.openingBalance),
        notes: input.notes ?? null,
        active: input.active,
      },
      select: supplierSelect,
    });

    if (isPositive(input.openingBalance)) {
      // Positive means the business owes the supplier, matching the sign
      // convention purchases (+) and payments (−) will use.
      await tx.supplierTransaction.create({
        data: {
          supplierId: supplier.id,
          type: LedgerEntryType.OPENING_BALANCE,
          amount: toDecimal(input.openingBalance),
          referenceType: 'SUPPLIER',
          referenceId: supplier.id,
          notes: 'Opening balance',
          createdById: actorId,
        },
      });
    }

    logger.info({ supplierId: supplier.id, openingBalance: input.openingBalance }, 'Supplier created');
    return toView(supplier);
  });
}

export async function updateSupplier(id: string, input: UpdateSupplierInput, actorId: string): Promise<SupplierView> {
  const existing = await prisma.supplier.findUnique({ where: { id }, select: { id: true } });
  if (!existing) throw notFound('That supplier was not found.');

  const row = await prisma.supplier.update({
    where: { id },
    data: {
      ...(input.companyName === undefined ? {} : { companyName: input.companyName }),
      ...(input.contactPerson === undefined ? {} : { contactPerson: input.contactPerson }),
      ...(input.phone === undefined ? {} : { phone: input.phone }),
      ...(input.address === undefined ? {} : { address: input.address }),
      ...(input.notes === undefined ? {} : { notes: input.notes }),
      ...(input.active === undefined ? {} : { active: input.active }),
    },
    select: supplierSelect,
  });

  logger.info({ supplierId: row.id, by: actorId }, 'Supplier updated');
  return toView(row);
}
