import { InvoiceStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';

export type DateRange = { from?: Date; to?: Date };
const dateWhere = (range: DateRange) => range.from || range.to ? { date: { ...(range.from ? { gte: range.from } : {}), ...(range.to ? { lte: range.to } : {}) } } : {};

export async function salesReport(range: DateRange) {
  const rows = await prisma.invoice.findMany({ where: { status: InvoiceStatus.POSTED, ...dateWhere(range) }, include: { customer: { select: { name: true } }, items: true }, orderBy: { date: 'desc' } });
  const total = rows.reduce((sum, row) => sum.add(row.total), new Prisma.Decimal(0));
  return { rows, totals: { sales: total, invoices: rows.length } };
}

export async function stockReport() {
  const rows = await prisma.product.findMany({ where: { active: true }, select: { id: true, name: true, sku: true, unit: true, currentStock: true, minimumStock: true, purchasePrice: true, sellingPrice: true, category: { select: { name: true } } }, orderBy: { name: 'asc' } });
  return { rows, totals: { products: rows.length, stockValue: rows.reduce((sum, row) => sum.add(row.currentStock.mul(row.purchasePrice)), new Prisma.Decimal(0)) } };
}

export async function outstandingReport(party: 'customer' | 'supplier') {
  if (party === 'customer') {
    const rows = await prisma.$queryRaw<Array<{ id: string; name: string; phone: string | null; balance: Prisma.Decimal }>>`SELECT customer.id, customer.name, customer.phone, COALESCE(SUM(entry.amount), 0) AS balance FROM "Customer" customer LEFT JOIN "CustomerTransaction" entry ON entry."customerId" = customer.id WHERE customer.active = true GROUP BY customer.id HAVING COALESCE(SUM(entry.amount), 0) <> 0 ORDER BY balance DESC`;
    return { rows, totals: { outstanding: rows.reduce((sum, row) => sum.add(row.balance), new Prisma.Decimal(0)) } };
  }
  const rows = await prisma.$queryRaw<Array<{ id: string; name: string; phone: string | null; balance: Prisma.Decimal }>>`SELECT supplier.id, supplier."companyName" AS name, supplier.phone, COALESCE(SUM(entry.amount), 0) AS balance FROM "Supplier" supplier LEFT JOIN "SupplierTransaction" entry ON entry."supplierId" = supplier.id WHERE supplier.active = true GROUP BY supplier.id HAVING COALESCE(SUM(entry.amount), 0) <> 0 ORDER BY balance DESC`;
  return { rows, totals: { outstanding: rows.reduce((sum, row) => sum.add(row.balance), new Prisma.Decimal(0)) } };
}

export async function profitReport(range: DateRange) {
  const rows = await prisma.invoiceItem.findMany({ where: { invoice: { status: InvoiceStatus.POSTED, ...dateWhere(range) } }, select: { quantity: true, lineTotal: true, purchasePrice: true } });
  const sales = rows.reduce((sum, row) => sum.add(row.lineTotal), new Prisma.Decimal(0));
  const cost = rows.reduce((sum, row) => sum.add(row.purchasePrice.mul(row.quantity)), new Prisma.Decimal(0));
  return { rows: [], totals: { sales, costOfGoods: cost, grossProfit: sales.sub(cost) } };
}
