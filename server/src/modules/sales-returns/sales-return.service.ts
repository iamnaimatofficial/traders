import { randomUUID } from 'node:crypto';
import { InvoiceStatus, LedgerEntryType, Prisma, SalesReturnStatus, StockDirection, StockMovementType } from '@prisma/client';
import type { ReturnReason } from '@prisma/client';
import { logger } from '../../config/logger.js';
import { prisma } from '../../config/prisma.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import { localDateBounds } from '../../utils/date-range.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { skipFor } from '../../utils/query.js';
import { getBusinessTimezone } from '../business/business.service.js';
import { cashPosition } from '../cash/cash.service.js';
import { formatMoney, formatQuantity } from '../documents/format.js';
import { INVOICE_TRANSACTION_OPTIONS, getCustomerBalance } from '../invoices/invoice.service.js';
import type { InvoiceDetailView } from '../invoices/invoice.service.js';
import { convertEntered, lockProducts, postStockMovements } from '../stock/stock.service.js';
import type { EnteredUnit } from '../stock/stock.service.js';
import { loadBills, pricePer, purchasesOf, sourcesOf } from './sold-lines.js';
import type { BillLine, Purchases } from './sold-lines.js';
import { returnFigures, returnFiguresBy } from './return-figures.js';
import type {
  CreateSalesReturnInput,
  ListSalesReturnsQuery,
  ReturnableBillsQuery,
  SalesReturnStatsQuery,
} from './sales-return.schema.js';

/**
 * Goods a customer brings back.
 *
 * One transaction writes the note, puts what can be sold again on the shelf, takes what was
 * not given in cash off the customer's balance, and records the cash. Cancelling undoes all
 * of it. Cash needs no row of its own: `cash.service` reads it from the return, so a
 * cancelled one stops counting by itself.
 *
 * The balance is moved by one entry for the part that came off it, not by the whole return
 * and then the cash back: the second would read as new credit and make an old debt look new.
 */

const ZERO = new Prisma.Decimal(0);
export const RETURN_REFERENCE = 'SALES_RETURN';

const returnSelect = {
  id: true,
  returnNumber: true,
  date: true,
  status: true,
  total: true,
  cashPaid: true,
  previousBalance: true,
  notes: true,
  cancelReason: true,
  cancelledAt: true,
  createdAt: true,
  customer: { select: { id: true, code: true, name: true, phone: true, address: true } },
  createdBy: { select: { name: true } },
  items: {
    select: {
      id: true,
      productId: true,
      productName: true,
      sku: true,
      unitName: true,
      conversion: true,
      quantity: true,
      baseQuantity: true,
      unitPrice: true,
      lineTotal: true,
      reason: true,
      restocked: true,
      invoiceItem: { select: { invoice: { select: { id: true, invoiceNumber: true } } } },
    },
    orderBy: { position: 'asc' },
  },
} satisfies Prisma.SalesReturnSelect;

type ReturnRow = Prisma.SalesReturnGetPayload<{ select: typeof returnSelect }>;

function toView(row: ReturnRow) {
  const offBalance = row.total.sub(row.cashPaid);
  return {
    id: row.id,
    returnNumber: row.returnNumber,
    date: row.date,
    status: row.status,
    customerId: row.customer.id,
    customerCode: row.customer.code,
    customerName: row.customer.name,
    customerPhone: row.customer.phone,
    customerAddress: row.customer.address,
    total: decimalToString(row.total),
    cashPaid: decimalToString(row.cashPaid),
    /** The part of the total that came off what the customer owes. */
    offBalance: decimalToString(offBalance),
    /** What the customer owed just before, and just after. */
    previousBalance: decimalToString(row.previousBalance),
    newBalance: decimalToString(row.previousBalance.sub(offBalance)),
    notes: row.notes,
    cancelReason: row.cancelReason,
    cancelledAt: row.cancelledAt,
    createdByName: row.createdBy.name,
    items: row.items.map((item) => ({
      id: item.id,
      productId: item.productId,
      productName: item.productName,
      sku: item.sku,
      unitName: item.unitName,
      conversion: decimalToString(item.conversion),
      quantity: decimalToString(item.quantity),
      unitPrice: decimalToString(item.unitPrice),
      lineTotal: decimalToString(item.lineTotal),
      reason: item.reason,
      restocked: item.restocked,
      invoiceId: item.invoiceItem?.invoice.id ?? null,
      invoiceNumber: item.invoiceItem?.invoice.invoiceNumber ?? null,
    })),
  };
}

export type SalesReturnView = ReturnType<typeof toView>;

export async function getSalesReturn(id: string): Promise<SalesReturnView> {
  const row = await prisma.salesReturn.findUnique({ where: { id }, select: returnSelect });
  if (!row) throw notFound('That return was not found.');
  return toView(row);
}

/** One line worked out: what it is worth, and what it cost. */
interface ResolvedLine extends EnteredUnit {
  productId: string;
  productName: string;
  sku: string;
  invoiceItemId: string | null;
  unitPrice: Prisma.Decimal;
  lineTotal: Prisma.Decimal;
  cost: Prisma.Decimal;
  reason: ReturnReason;
  restocked: boolean;
}

const at = (index: number, field: string, message: string) => ({ fieldErrors: { [`items.${index}.${field}`]: [message] } });

/** The bill lines the items came from, checked to be this customer's and still standing. */
async function billLinesFor(tx: Prisma.TransactionClient, input: CreateSalesReturnInput): Promise<Map<string, BillLine & { invoiceNumber: string }>> {
  const itemIds = [...new Set(input.items.flatMap((item) => (item.invoiceItemId ? [item.invoiceItemId] : [])))];
  if (itemIds.length === 0) return new Map();

  const owners = await tx.invoiceItem.findMany({ where: { id: { in: itemIds } }, select: { invoiceId: true } });
  const invoiceIds = [...new Set(owners.map((owner) => owner.invoiceId))].sort();
  if (invoiceIds.length > 0) {
    // Bills before products, the order cancelling a sale takes them in. Held, so the bill
    // cannot be cancelled while this is deciding what is left on it.
    await tx.$queryRaw`
      SELECT id FROM "Invoice" WHERE id IN (${Prisma.join(invoiceIds.map((id) => Prisma.sql`${id}::uuid`))}) ORDER BY id FOR UPDATE
    `;
  }
  await lockProducts(tx, input.items.map((item) => item.productId));

  const lines = new Map<string, BillLine & { invoiceNumber: string }>();
  for (const bill of await loadBills(invoiceIds, tx)) {
    if (bill.customerId !== input.customerId) {
      throw unprocessable(`${bill.invoiceNumber} is another customer's bill.`);
    }
    if (bill.status !== InvoiceStatus.POSTED) {
      throw conflict(`${bill.invoiceNumber} has been cancelled, so nothing can be returned from it.`);
    }
    for (const line of bill.lines) lines.set(line.invoiceItemId, { ...line, invoiceNumber: bill.invoiceNumber });
  }
  return lines;
}

async function resolveLines(
  tx: Prisma.TransactionClient,
  input: CreateSalesReturnInput,
  customerName: string,
  billLines: Map<string, BillLine & { invoiceNumber: string }>,
): Promise<ResolvedLine[]> {
  const productIds = [...new Set(input.items.map((item) => item.productId))];
  const [products, purchases] = [
    await tx.product.findMany({
      where: { id: { in: productIds } },
      select: {
        id: true,
        name: true,
        sku: true,
        baseUnitId: true,
        baseUnit: { select: { name: true } },
        units: {
          where: { active: true },
          select: { unitId: true, conversion: true, unit: { select: { name: true } } },
        },
      },
    }),
    await purchasesOf(input.customerId, tx, productIds),
  ];
  const productById = new Map(products.map((product) => [product.id, product]));
  // What this customer bought and still has. Lines from a bill and loose ones draw on the same goods.
  const held = new Map([...purchases].map(([id, bought]) => [id, bought.bought.sub(bought.returned)]));
  const left = new Map([...billLines].map(([id, line]) => [id, { quantity: line.left, amount: line.leftAmount }]));

  return input.items.map((item, index) => {
    const product = productById.get(item.productId);
    if (!product) throw unprocessable(`Line ${index + 1}: that product was not found.`, at(index, 'productId', 'Choose a product.'));
    const entered = convertEntered(product, item.unitId, item.quantity);
    if (!entered) {
      throw unprocessable(`Line ${index + 1}: ${product.name} is not sold in that unit.`, at(index, 'unitId', 'Choose one of the product’s units.'));
    }

    const sale = item.invoiceItemId ? billLines.get(item.invoiceItemId) : undefined;
    if (item.invoiceItemId && sale?.productId !== product.id) {
      throw unprocessable(`Line ${index + 1}: ${product.name} is not that item on the bill.`, at(index, 'invoiceItemId', 'Choose it from the bill again.'));
    }

    const rate = sale ?? purchases.get(product.id);
    const holding = held.get(product.id);
    if (!rate || !holding) {
      const message = `${product.name} was never sold to ${customerName}, so it cannot be returned.`;
      throw unprocessable(message, at(index, 'productId', message));
    }
    const unitPrice = item.unitPrice !== undefined ? toDecimal(item.unitPrice) : pricePer(rate, entered.conversion);
    let lineTotal = entered.quantity.mul(unitPrice).toDecimalPlaces(2);

    if (sale) {
      const remaining = left.get(sale.invoiceItemId)!;
      if (entered.baseQuantity.gt(remaining.quantity)) {
        const message = remaining.quantity.gt(0)
          ? `Only ${formatQuantity(remaining.quantity.toString())} ${product.baseUnit.name} of ${product.name} is left to return on ${sale.invoiceNumber}.`
          : `All the ${product.name} on ${sale.invoiceNumber} has been returned.`;
        throw unprocessable(message, at(index, 'quantity', message));
      }
      // The last of a line takes what is left of its money, so returning all of a bill
      // gives back exactly what was paid for it.
      if (item.unitPrice === undefined && entered.baseQuantity.equals(remaining.quantity)) lineTotal = remaining.amount;
      left.set(sale.invoiceItemId, {
        quantity: remaining.quantity.sub(entered.baseQuantity),
        amount: Prisma.Decimal.max(remaining.amount.sub(lineTotal), ZERO),
      });
    }
    if (entered.baseQuantity.gt(holding)) {
      const message = holding.gt(0)
        ? `Only ${formatQuantity(holding.toString())} ${product.baseUnit.name} of ${product.name} was sold to ${customerName} and not returned yet.`
        : `All the ${product.name} sold to ${customerName} has already been returned.`;
      throw unprocessable(message, at(index, 'quantity', message));
    }
    held.set(product.id, holding.sub(entered.baseQuantity));

    return {
      ...entered,
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      invoiceItemId: sale?.invoiceItemId ?? null,
      unitPrice,
      lineTotal,
      // At what its own sale counted it, so the sale and its return cancel out.
      cost: rate.costPerBase.mul(entered.baseQuantity).toDecimalPlaces(2),
      reason: item.reason,
      restocked: item.restock,
    };
  });
}

/** Makes a return, or hands back the one this request already made. */
export async function createSalesReturn(
  input: CreateSalesReturnInput,
  actorId: string,
): Promise<{ salesReturn: SalesReturnView; replayed: boolean }> {
  const saved = await prisma.$transaction(async (tx) => {
    const customer = await tx.customer.findUnique({ where: { id: input.customerId }, select: { id: true, name: true } });
    if (!customer) throw notFound('That customer was not found.');

    const sameRequest = () =>
      tx.salesReturn.findUnique({ where: { clientRequestId: input.clientRequestId }, select: { id: true } });
    const billLines = await billLinesFor(tx, input);
    await lockProducts(tx, input.items.map((item) => item.productId));
    // Asked once the products are held: a second copy of this request waited for them, and
    // by now the first has been saved.
    const existing = await sameRequest();
    if (existing) return { id: existing.id, replayed: true };

    const lines = await resolveLines(tx, input, customer.name, billLines);
    const total = lines.reduce((sum, line) => sum.add(line.lineTotal), ZERO);

    // The business row is held for the rest, which hands out the number and keeps two
    // people from giving away the same cash.
    const business = await tx.business.findFirst({ select: { id: true }, orderBy: { createdAt: 'asc' } });
    if (!business) throw conflict('Business settings have not been initialised. Complete first-run setup.');
    const { nextReturnNumber, currency } = await tx.business.update({
      where: { id: business.id },
      data: { nextReturnNumber: { increment: 1 } },
      select: { nextReturnNumber: true, currency: true },
    });
    const money = (value: Prisma.Decimal | string) => `${currency} ${formatMoney(value.toString())}`;

    if (!total.equals(toDecimal(input.total))) {
      throw conflict(`This return is now worth ${money(total)}. A price or an earlier return changed, so check it and save again.`);
    }
    const cashPaid = toDecimal(input.cashPaid);
    if (cashPaid.gt(total)) {
      const message = `The return is only worth ${money(total)}.`;
      throw unprocessable(message, { fieldErrors: { cashPaid: [message] } });
    }
    if (cashPaid.gt(0)) {
      const { inHand } = await cashPosition(undefined, tx);
      if (cashPaid.gt(toDecimal(inHand))) {
        const message = `There is only ${money(inHand)} cash in hand.`;
        throw unprocessable(message, { fieldErrors: { cashPaid: [message] } });
      }
    }

    const previousBalance = await getCustomerBalance(customer.id, tx);
    const returnNumber = `RN-${String(nextReturnNumber - 1).padStart(6, '0')}`;
    const sources = await sourcesOf(customer.id, lines, tx);
    const items = lines.map((line, position) => ({ id: randomUUID(), ...line, position }));
    const { id } = await tx.salesReturn.create({
      data: {
        returnNumber,
        customerId: customer.id,
        total,
        cashPaid,
        previousBalance,
        notes: input.notes ?? null,
        clientRequestId: input.clientRequestId,
        createdById: actorId,
        items: { createMany: { data: items } },
      },
      select: { id: true },
    });
    await tx.salesReturnSource.createMany({
      data: items.flatMap((item, index) => sources[index]!.map((source) => ({ returnItemId: item.id, ...source }))),
    });

    await postStockMovements(
      tx,
      lines
        .filter((line) => line.restocked)
        .map((line) => ({
          productId: line.productId,
          quantity: line.baseQuantity.toString(),
          entered: { unitName: line.unitName, conversion: line.conversion, quantity: line.quantity },
          direction: StockDirection.IN,
          movementType: StockMovementType.RETURN,
          referenceType: RETURN_REFERENCE,
          referenceId: id,
          notes: `Return ${returnNumber}`,
          createdById: actorId,
          // Something no longer sold can still come back.
          allowInactiveProduct: true,
        })),
    );

    const offBalance = total.sub(cashPaid);
    if (offBalance.gt(0)) {
      await tx.customerTransaction.create({
        data: {
          customerId: customer.id,
          type: LedgerEntryType.RETURN,
          amount: offBalance.negated(),
          referenceType: RETURN_REFERENCE,
          referenceId: id,
          notes: `Return ${returnNumber}`,
          createdById: actorId,
        },
      });
    }

    logger.info({ returnId: id, returnNumber, total: total.toString(), cash: cashPaid.toString(), by: actorId }, 'Sales return saved');
    return { id, replayed: false };
  }, INVOICE_TRANSACTION_OPTIONS);

  return { salesReturn: await getSalesReturn(saved.id), replayed: saved.replayed };
}

/** Undoes a return entered by mistake: its stock, the balance and the cash. The note stays, marked cancelled. */
export async function cancelSalesReturn(id: string, reason: string, actorId: string): Promise<SalesReturnView> {
  await prisma.$transaction(async (tx) => {
    // Locked before its status is read, so pressing Cancel twice undoes it once.
    await tx.$queryRaw`SELECT id FROM "SalesReturn" WHERE id = ${id}::uuid FOR UPDATE`;
    const row = await tx.salesReturn.findUnique({ where: { id }, select: { ...returnSelect, customerId: true } });
    if (!row) throw notFound('That return was not found.');
    if (row.status === SalesReturnStatus.CANCELLED) throw conflict('That return has already been cancelled.');

    const note = `Cancelled ${row.returnNumber}: ${reason}`;
    await postStockMovements(
      tx,
      row.items
        .filter((item) => item.restocked)
        .map((item) => ({
          productId: item.productId,
          quantity: item.baseQuantity.toString(),
          entered: { unitName: item.unitName, conversion: item.conversion, quantity: item.quantity },
          direction: StockDirection.OUT,
          movementType: StockMovementType.REVERSAL,
          referenceType: RETURN_REFERENCE,
          referenceId: id,
          notes: note,
          createdById: actorId,
          allowInactiveProduct: true,
        })),
    );

    const offBalance = row.total.sub(row.cashPaid);
    if (offBalance.gt(0)) {
      await tx.customerTransaction.create({
        data: {
          customerId: row.customerId,
          type: LedgerEntryType.REVERSAL,
          amount: offBalance,
          referenceType: RETURN_REFERENCE,
          referenceId: id,
          notes: note,
          createdById: actorId,
        },
      });
    }

    await tx.salesReturn.update({
      where: { id },
      data: { status: SalesReturnStatus.CANCELLED, cancelReason: reason, cancelledAt: new Date(), cancelledById: actorId },
    });
    logger.info({ returnId: id, returnNumber: row.returnNumber, by: actorId }, 'Sales return cancelled');
  }, INVOICE_TRANSACTION_OPTIONS);

  return getSalesReturn(id);
}

async function dateWhere(query: { dateFrom?: string; dateTo?: string }) {
  const { start, end } = localDateBounds(query.dateFrom, query.dateTo, await getBusinessTimezone());
  return { start, end };
}

export async function listSalesReturns(query: ListSalesReturnsQuery): Promise<{ rows: SalesReturnView[]; total: number }> {
  const { start, end } = await dateWhere(query);
  const contains = { contains: query.search, mode: 'insensitive' as const };
  const where: Prisma.SalesReturnWhereInput = {
    ...(query.returnStatus === 'all' ? {} : { status: query.returnStatus }),
    ...(query.reason === 'all' ? {} : { items: { some: { reason: query.reason } } }),
    ...(start || end ? { date: { ...(start ? { gte: start } : {}), ...(end ? { lt: end } : {}) } } : {}),
    ...(query.search
      ? {
          OR: [
            { returnNumber: contains },
            { customer: { name: contains } },
            { items: { some: { OR: [{ productName: contains }, { sku: contains }, { invoiceItem: { invoice: { invoiceNumber: contains } } }] } } },
          ],
        }
      : {}),
  };
  const [rows, total] = await Promise.all([
    prisma.salesReturn.findMany({
      where,
      select: returnSelect,
      orderBy: [{ date: 'desc' }, { returnNumber: 'desc' }],
      skip: skipFor(query),
      take: query.pageSize,
    }),
    prisma.salesReturn.count({ where }),
  ]);
  return { rows: rows.map(toView), total };
}

const TOP = 5;

/** What the returns of a period add up to, and why goods came back. Cancelled ones are left out. */
export async function getSalesReturnStats(query: SalesReturnStatsQuery) {
  const range = await dateWhere(query);
  const inRange = range.start || range.end ? { date: { ...(range.start ? { gte: range.start } : {}), ...(range.end ? { lt: range.end } : {}) } } : {};
  const where: Prisma.SalesReturnWhereInput = { status: SalesReturnStatus.POSTED, ...inRange };
  const [totals, restocked, figures, sales, byReason, byProduct] = await Promise.all([
    prisma.salesReturn.aggregate({ where, _sum: { total: true, cashPaid: true }, _count: { _all: true } }),
    prisma.salesReturnItem.aggregate({ where: { restocked: true, salesReturn: where }, _sum: { lineTotal: true } }),
    returnFigures(range),
    prisma.invoice.aggregate({ where: { status: InvoiceStatus.POSTED, ...inRange }, _sum: { total: true } }),
    returnFiguresBy(Prisma.sql`item.reason::text`, range),
    returnFiguresBy(Prisma.sql`p.id::text`, range),
  ]);

  const ranked = (figures: typeof byReason) =>
    [...figures].sort(([a, x], [b, y]) => y.amount.comparedTo(x.amount) || a.localeCompare(b)).slice(0, TOP);
  const top = ranked(byProduct);
  const names = new Map(
    (await prisma.product.findMany({ where: { id: { in: top.map(([id]) => id) } }, select: { id: true, name: true } })).map((row) => [row.id, row.name]),
  );
  const total = totals._sum.total ?? ZERO;
  const cashPaid = totals._sum.cashPaid ?? ZERO;
  return {
    total: decimalToString(total),
    count: totals._count._all,
    /** What was sold in the same period, to read the returns against. */
    sales: decimalToString(sales._sum.total ?? ZERO),
    /** Went back on the shelf, at what the customer was given for it. */
    restocked: decimalToString(restocked._sum.lineTotal ?? ZERO),
    lostAtCost: decimalToString(figures.lost),
    cashPaid: decimalToString(cashPaid),
    offBalance: decimalToString(total.sub(cashPaid)),
    byReason: ranked(byReason).map(([reason, row]) => ({ reason: reason as ReturnReason, amount: decimalToString(row.amount) })),
    byProduct: top.map(([productId, row]) => ({ productId, name: names.get(productId) ?? '', amount: decimalToString(row.amount) })),
  };
}

type PackedProduct = { baseUnitId: string; baseUnit: { name: string }; units: { unitId: string; conversion: Prisma.Decimal; unit: { name: string } }[] };

const packing = {
  id: true,
  baseUnitId: true,
  baseUnit: { select: { name: true } },
  units: { where: { active: true }, select: { unitId: true, conversion: true, unit: { select: { name: true } } }, orderBy: { conversion: 'asc' } },
} satisfies Prisma.ProductSelect;

/** The units a product is handled in now, smallest first, with what was paid for one of each. */
function pricedUnits(product: PackedProduct, rate: Purchases | BillLine) {
  return [
    { unitId: product.baseUnitId, name: product.baseUnit.name, conversion: new Prisma.Decimal(1) },
    ...product.units.map((unit) => ({ unitId: unit.unitId, name: unit.unit.name, conversion: unit.conversion })),
  ].map((unit) => ({ ...unit, conversion: decimalToString(unit.conversion), price: decimalToString(pricePer(rate, unit.conversion)) }));
}

/** What the New return page needs about a customer: what they owe, and what they bought before. */
export async function getCustomerPurchases(customerId: string) {
  const customer = await prisma.customer.findUnique({ where: { id: customerId }, select: { id: true } });
  if (!customer) throw notFound('That customer was not found.');
  const [balance, cash, purchases] = await Promise.all([getCustomerBalance(customerId), cashPosition(), purchasesOf(customerId)]);
  const products = await prisma.product.findMany({ where: { id: { in: [...purchases.keys()] } }, select: packing });
  return {
    balance: decimalToString(balance),
    cashInHand: cash.inHand,
    products: products.map((product) => {
      const bought = purchases.get(product.id)!;
      return {
        productId: product.id,
        bought: decimalToString(bought.bought),
        returned: decimalToString(bought.returned),
        invoiceNumber: bought.invoiceNumber,
        date: bought.date,
        /** What they last paid for one, by unit id. */
        prices: Object.fromEntries(pricedUnits(product, bought).map((unit) => [unit.unitId, unit.price])),
        /** What one base unit cost the shop. */
        cost: decimalToString(bought.costPerBase.toDecimalPlaces(4)),
      };
    }),
  };
}

const BILLS_SHOWN = 20;

/** Bills to bring items in from, newest first, saying which have nothing left to return. */
export async function listReturnableBills(query: ReturnableBillsQuery) {
  const contains = { contains: query.search, mode: 'insensitive' as const };
  const found = await prisma.invoice.findMany({
    where: {
      status: InvoiceStatus.POSTED,
      ...(query.customerId ? { customerId: query.customerId } : {}),
      ...(query.search
        ? { OR: [{ invoiceNumber: contains }, { customer: { name: contains } }, { items: { some: { productName: contains } } }] }
        : {}),
    },
    select: { id: true, total: true },
    orderBy: [{ date: 'desc' }, { invoiceNumber: 'desc' }],
    take: BILLS_SHOWN,
  });
  const bills = new Map((await loadBills(found.map((row) => row.id))).map((bill) => [bill.id, bill]));
  return found.map(({ id, total }) => {
    const bill = bills.get(id)!;
    return {
      id,
      invoiceNumber: bill.invoiceNumber,
      date: bill.date,
      customerId: bill.customerId,
      customerName: bill.customerName,
      total: decimalToString(total),
      products: bill.lines.map((line) => line.productName),
      returnable: bill.lines.some((line) => line.left.gt(0)),
    };
  });
}

/** One bill, with what is left to return on each line. */
export async function getReturnableBill(invoiceId: string) {
  const [bill] = await loadBills([invoiceId]);
  if (!bill) throw notFound('That invoice was not found.');
  if (bill.status !== InvoiceStatus.POSTED) throw conflict('Only a posted invoice can have returns.');
  const products = new Map(
    (await prisma.product.findMany({ where: { id: { in: bill.lines.map((line) => line.productId) } }, select: packing })).map((row) => [row.id, row]),
  );
  return {
    id: bill.id,
    invoiceNumber: bill.invoiceNumber,
    date: bill.date,
    customerId: bill.customerId,
    customerName: bill.customerName,
    items: bill.lines.map((line) => ({
      invoiceItemId: line.invoiceItemId,
      productId: line.productId,
      productName: line.productName,
      sku: line.sku,
      /** The unit it was sold in, for choosing the same one first. */
      unitName: line.unitName,
      conversion: decimalToString(line.conversion),
      sold: decimalToString(line.baseQuantity),
      left: decimalToString(line.left),
      leftAmount: decimalToString(line.leftAmount),
      units: pricedUnits(products.get(line.productId)!, line),
      cost: decimalToString(line.costPerBase.toDecimalPlaces(4)),
    })),
  };
}

/** An invoice with what came back from it. */
export async function withReturns(invoice: InvoiceDetailView) {
  const rows = await prisma.salesReturnSource.findMany({
    where: { invoiceItem: { invoiceId: invoice.id }, returnItem: { salesReturn: { status: SalesReturnStatus.POSTED } } },
    select: {
      invoiceItemId: true,
      baseQuantity: true,
      amount: true,
      returnItem: { select: { reason: true, salesReturn: { select: { id: true, returnNumber: true, date: true } } } },
    },
    orderBy: [{ returnItem: { salesReturn: { date: 'desc' } } }, { returnItem: { position: 'asc' } }],
  });

  const returned = new Map<string, Prisma.Decimal>();
  const returns = new Map<string, { id: string; returnNumber: string; date: Date; amount: Prisma.Decimal; reasons: Set<ReturnReason> }>();
  for (const row of rows) {
    const { salesReturn, reason } = row.returnItem;
    returned.set(row.invoiceItemId, (returned.get(row.invoiceItemId) ?? ZERO).add(row.baseQuantity));
    const entry = returns.get(salesReturn.id) ?? { ...salesReturn, amount: ZERO, reasons: new Set<ReturnReason>() };
    entry.amount = entry.amount.add(row.amount);
    entry.reasons.add(reason);
    returns.set(entry.id, entry);
  }

  return {
    ...invoice,
    items: invoice.items.map((item) => ({
      ...item,
      /** Base units of it brought back. */
      returnedQuantity: decimalToString(returned.get(item.id) ?? ZERO),
    })),
    returns: [...returns.values()].map((entry) => ({
      ...entry,
      amount: decimalToString(entry.amount),
      reasons: [...entry.reasons],
    })),
  };
}
