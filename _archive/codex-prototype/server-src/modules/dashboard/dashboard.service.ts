import { InvoiceStatus, Prisma } from '@prisma/client';
import { prisma } from '../../config/prisma.js';

function startOfDay(date: Date) { const value = new Date(date); value.setHours(0, 0, 0, 0); return value; }
function startOfMonth(date: Date) { return new Date(date.getFullYear(), date.getMonth(), 1); }

export async function getDashboardSummary(now = new Date()) {
  const today = startOfDay(now);
  const month = startOfMonth(now);
  const [todaySales, monthlySales, customerBalance, supplierBalance, totalCustomers, totalProducts, lowStockRows, recentInvoices, salesOverview, topProducts] = await Promise.all([
    prisma.invoice.aggregate({ where: { status: InvoiceStatus.POSTED, date: { gte: today } }, _sum: { total: true } }),
    prisma.invoice.aggregate({ where: { status: InvoiceStatus.POSTED, date: { gte: month } }, _sum: { total: true } }),
    prisma.customerTransaction.aggregate({ _sum: { amount: true } }),
    prisma.supplierTransaction.aggregate({ _sum: { amount: true } }),
    prisma.customer.count({ where: { active: true } }),
    prisma.product.count({ where: { active: true } }),
    prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*)::bigint AS count FROM "Product" WHERE active = true AND "currentStock" <= "minimumStock"`,
    prisma.invoice.findMany({ where: { status: InvoiceStatus.POSTED }, include: { customer: { select: { name: true } } }, orderBy: { date: 'desc' }, take: 6 }),
    prisma.$queryRaw<Array<{ date: Date; total: Prisma.Decimal }>>`SELECT DATE(date) AS date, COALESCE(SUM(total), 0) AS total FROM "Invoice" WHERE status = 'POSTED' AND date >= ${new Date(now.getTime() - 6 * 86400000)} GROUP BY DATE(date) ORDER BY DATE(date)`,
    prisma.$queryRaw<Array<{ productId: string; name: string; quantity: Prisma.Decimal; sales: Prisma.Decimal }>>`SELECT item."productId", item."productName" AS name, SUM(item.quantity) AS quantity, SUM(item."lineTotal") AS sales FROM "InvoiceItem" item JOIN "Invoice" invoice ON invoice.id = item."invoiceId" WHERE invoice.status = 'POSTED' GROUP BY item."productId", item."productName" ORDER BY quantity DESC LIMIT 5`,
  ]);
  const business = await prisma.business.findFirst({ select: { currency: true } });
  return {
    currency: business?.currency ?? 'PKR',
    sales: { today: todaySales._sum.total ?? 0, month: monthlySales._sum.total ?? 0 },
    receivables: customerBalance._sum.amount ?? 0,
    payables: supplierBalance._sum.amount ?? 0,
    customers: totalCustomers,
    products: totalProducts,
    lowStock: Number(lowStockRows[0]?.count ?? 0),
    recentInvoices,
    salesOverview,
    topProducts,
  };
}
