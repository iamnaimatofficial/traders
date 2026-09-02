import { LedgerEntryType, Prisma, StockDirection, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { postStockTransaction } from '../stock/stock.service.js';

export async function createCustomer(input: { name: string; phone?: string; address?: string; typeId: string; openingBalance: number; creditLimit?: number; notes?: string; active: boolean }, userId: string) {
  return prisma.$transaction(async (tx) => {
    const customer = await tx.customer.create({ data: input });
    if (new Prisma.Decimal(input.openingBalance).gt(0)) {
      await tx.customerTransaction.create({ data: { customerId: customer.id, type: LedgerEntryType.OPENING_BALANCE, amount: input.openingBalance, referenceType: 'CUSTOMER', referenceId: customer.id, notes: 'Opening balance', createdById: userId } });
    }
    return customer;
  });
}

export async function createProduct(input: { name: string; sku: string; barcode?: string; categoryId: string; unit: string; purchasePrice: number; sellingPrice: number; wholesalePrice?: number; openingStock: number; minimumStock: number; description?: string; active: boolean }, userId: string) {
  const { openingStock, ...productInput } = input;
  return prisma.$transaction(async (tx) => {
    const product = await tx.product.create({ data: productInput });
    if (openingStock > 0) await postStockTransaction(tx, { productId: product.id, quantity: openingStock, direction: StockDirection.IN, movementType: StockMovementType.OPENING, referenceType: 'PRODUCT', referenceId: product.id, notes: 'Opening stock', createdById: userId });
    return tx.product.findUniqueOrThrow({ where: { id: product.id }, include: { category: true } });
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function createSupplier(input: { companyName: string; contactPerson?: string; phone?: string; address?: string; openingBalance: number; notes?: string; active: boolean }, userId: string) {
  return prisma.$transaction(async (tx) => {
    const supplier = await tx.supplier.create({ data: input });
    if (new Prisma.Decimal(input.openingBalance).gt(0)) {
      await tx.supplierTransaction.create({ data: { supplierId: supplier.id, type: LedgerEntryType.OPENING_BALANCE, amount: input.openingBalance, referenceType: 'SUPPLIER', referenceId: supplier.id, notes: 'Opening balance', createdById: userId } });
    }
    return supplier;
  });
}
