import { randomUUID } from 'node:crypto';
import { LedgerEntryType, Prisma, StockDirection, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { unprocessable } from '../../utils/app-error.js';
import { decimalToString, toDecimal } from '../../utils/numeric.js';
import { convertEntered, lockProducts, weightedAverageCost } from './stock.service.js';
import type { CreateBulkEntryInput } from './stock.schema.js';

/**
 * Receiving stock for many products at once.
 *
 * What it does for each line is exactly what recording that one entry on its own
 * would do — the same conversion of cartons into base units, the same weighted
 * average of the product's cost, the same amount posted to the supplier — and the
 * parts that are arithmetic are the same functions (`convertEntered`,
 * `weightedAverageCost`), not copies. What differs is only how it is written:
 *
 *  - **All or nothing.** A delivery that is half recorded is worse than one that is
 *    not recorded, because nobody knows which half. Every line is checked first and
 *    every problem reported at once, each against its own line; only a delivery with
 *    no problems is written, in one transaction.
 *
 *  - **A few statements, not a few per line.** The products are locked and read
 *    together, each line is worked out in memory, and the results are written as
 *    one update, one batch of movements and one batch of supplier entries. On a
 *    database that is any distance away, a delivery of fifty products is the same
 *    handful of round trips as a delivery of one.
 *
 *  - **Once.** The delivery carries a batch id the browser made when the form
 *    opened, and every movement in it is stamped with that id. Receiving the same
 *    batch again returns what the first time did instead of doubling the stock.
 *
 * A product may appear on more than one line (the same product received in
 * cartons and in pieces). The lines are worked through in order against a running
 * figure for each product, so the second line sees the stock and the cost the
 * first one left, exactly as two entries recorded one after the other would.
 */

export const BULK_REFERENCE_TYPE = 'BULK_ENTRY';

export interface BulkEntryLineResult {
  /** Position in the request, from 0. */
  index: number;
  productId: string;
  productName: string;
  /** What was received, in the unit it arrived in. */
  quantity: string;
  unitName: string;
  /** The same, in the product's base unit. */
  baseQuantity: string;
  baseUnitName: string;
  /** The product's quantity after this line. */
  resultingStock: string;
  /** What this line cost; null when no cost was given. */
  totalCost: string | null;
}

export interface BulkEntryResult {
  batchId: string;
  /** True when this batch had already been recorded and nothing was written now. */
  replayed: boolean;
  lines: BulkEntryLineResult[];
  /** The cost of the costed lines together. */
  totalCost: string;
  supplierName: string | null;
  /** Each costed product's cost per base unit before and after. Absent when replayed. */
  costChanges: { productId: string; productName: string; previous: string; current: string }[];
}

interface Running {
  stock: Prisma.Decimal;
  cost: Prisma.Decimal;
  firstCost: Prisma.Decimal;
  costed: boolean;
}

export async function recordBulkEntry(input: CreateBulkEntryInput, actorId: string): Promise<BulkEntryResult> {
  const productIds = [...new Set(input.lines.map((line) => line.productId))];

  const outcome = await prisma.$transaction(
    async (tx): Promise<BulkEntryResult> => {
      // Locked first, in one statement and a fixed order, for the reason a single
      // entry locks its product: what is read below is what the writes land on.
      // The lock is also what makes the replay check below binding — a second copy
      // of the same delivery waits here until the first has committed, and then
      // finds its movements.
      await lockProducts(tx, productIds);

      const earlier = await tx.stockTransaction.findMany({
        where: { referenceType: BULK_REFERENCE_TYPE, referenceId: input.batchId },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          productId: true,
          unitName: true,
          enteredQuantity: true,
          quantity: true,
          resultingStock: true,
          totalCost: true,
          supplier: { select: { companyName: true } },
          product: { select: { name: true, baseUnit: { select: { name: true } } } },
        },
      });
      if (earlier.length > 0) {
        const total = earlier.reduce((sum, row) => (row.totalCost ? sum.add(row.totalCost) : sum), new Prisma.Decimal(0));
        return {
          batchId: input.batchId,
          replayed: true,
          lines: earlier.map((row, index) => ({
            index,
            productId: row.productId,
            productName: row.product.name,
            quantity: decimalToString(row.enteredQuantity),
            unitName: row.unitName,
            baseQuantity: decimalToString(row.quantity),
            baseUnitName: row.product.baseUnit.name,
            resultingStock: decimalToString(row.resultingStock),
            totalCost: row.totalCost ? decimalToString(row.totalCost) : null,
          })),
          totalCost: decimalToString(total),
          supplierName: earlier.find((row) => row.supplier)?.supplier?.companyName ?? null,
          costChanges: [],
        };
      }

      const [products, supplier] = await Promise.all([
        tx.product.findMany({
          where: { id: { in: productIds } },
          select: {
            id: true,
            name: true,
            active: true,
            currentStock: true,
            purchasePrice: true,
            baseUnitId: true,
            baseUnit: { select: { name: true } },
            units: { where: { active: true }, select: { unitId: true, conversion: true, unit: { select: { name: true } } } },
          },
        }),
        input.supplierId
          ? tx.supplier.findUnique({ where: { id: input.supplierId }, select: { id: true, companyName: true, active: true } })
          : Promise.resolve(null),
      ]);
      const byId = new Map(products.map((product) => [product.id, product]));

      // Every problem, each on its own line, before anything is written.
      const problems: Record<string, string[]> = {};
      const report = (path: string, message: string) => {
        (problems[path] ??= []).push(message);
      };

      if (input.supplierId) {
        if (!supplier) report('supplierId', 'That supplier was not found.');
        else if (!supplier.active) report('supplierId', 'That supplier is inactive, so a purchase cannot be recorded against them.');
      }

      const running = new Map<string, Running>();
      const movements: Prisma.StockTransactionCreateManyInput[] = [];
      const ledger: Prisma.SupplierTransactionCreateManyInput[] = [];
      const lines: BulkEntryLineResult[] = [];
      let total = new Prisma.Decimal(0);

      for (const [index, line] of input.lines.entries()) {
        const at = (field: string) => `lines.${index}.${field}`;
        const product = byId.get(line.productId);
        if (!product) {
          report(at('productId'), 'That product was not found.');
          continue;
        }
        if (!product.active) {
          report(at('productId'), 'That product is inactive, so its stock cannot be changed.');
          continue;
        }

        const entered = convertEntered(product, line.unitId, line.quantity);
        if (!entered) {
          report(at('unitId'), 'That product is not handled in that unit.');
          continue;
        }
        if (entered.baseQuantity.lte(0)) {
          report(at('quantity'), 'That quantity comes to nothing in the product’s own unit.');
          continue;
        }

        let totalCost: Prisma.Decimal | null = null;
        const unitCost = line.unitCost ? toDecimal(line.unitCost) : null;
        if (unitCost) {
          // Per the unit it arrived in, rounded to the cent once: the amount that is
          // stored, posted to the supplier and averaged into the product's cost.
          totalCost = entered.quantity.mul(unitCost).toDecimalPlaces(2);
          if (totalCost.lte(0)) {
            report(at('unitCost'), 'The total cost rounds to zero. Check the quantity and the cost.');
            continue;
          }
        }

        const state: Running = running.get(product.id) ?? {
          stock: product.currentStock,
          cost: product.purchasePrice,
          firstCost: product.purchasePrice,
          costed: false,
        };
        running.set(product.id, state);

        const movementId = randomUUID();
        const resultingStock = state.stock.add(entered.baseQuantity);

        if (totalCost) {
          state.cost = weightedAverageCost(state.stock, state.cost, entered.baseQuantity, totalCost);
          state.costed = true;
          total = total.add(totalCost);
        }
        state.stock = resultingStock;

        movements.push({
          id: movementId,
          productId: product.id,
          movementType: StockMovementType.ENTRY,
          direction: StockDirection.IN,
          unitName: entered.unitName,
          conversion: entered.conversion,
          enteredQuantity: entered.quantity,
          quantity: entered.baseQuantity,
          resultingStock,
          referenceType: BULK_REFERENCE_TYPE,
          referenceId: input.batchId,
          notes: input.notes ?? null,
          createdById: actorId,
          ...(unitCost && totalCost ? { unitCost, totalCost, supplierId: supplier?.id ?? null } : {}),
        });

        if (supplier && totalCost) {
          ledger.push({
            supplierId: supplier.id,
            type: LedgerEntryType.INVOICE,
            amount: totalCost,
            referenceType: 'PURCHASE',
            referenceId: movementId,
            notes: `Purchase · ${product.name} · ${decimalToString(entered.quantity)} ${entered.unitName}`,
            createdById: actorId,
          });
        }

        lines.push({
          index,
          productId: product.id,
          productName: product.name,
          quantity: decimalToString(entered.quantity),
          unitName: entered.unitName,
          baseQuantity: decimalToString(entered.baseQuantity),
          baseUnitName: product.baseUnit.name,
          resultingStock: decimalToString(resultingStock),
          totalCost: totalCost ? decimalToString(totalCost) : null,
        });
      }

      if (Object.keys(problems).length > 0) {
        const count = new Set(Object.keys(problems).map((path) => path.split('.')[1] ?? path)).size;
        throw unprocessable(
          `${count === 1 ? 'One line needs' : `${count} lines need`} attention. Nothing was recorded — fix ${count === 1 ? 'it' : 'them'} and send the delivery again.`,
          { fieldErrors: problems },
        );
      }

      // The products' new quantity and cost, one statement for all of them.
      const values = [...running.entries()].map(
        ([productId, state]) => Prisma.sql`(${productId}::uuid, ${state.stock.toString()}::numeric, ${state.cost.toString()}::numeric)`,
      );
      await tx.$executeRaw`
        UPDATE "Product" AS p
        SET "currentStock" = v.stock, "purchasePrice" = v.cost, "updatedAt" = NOW()
        FROM (VALUES ${Prisma.join(values)}) AS v(id, stock, cost)
        WHERE p.id = v.id
      `;
      await tx.stockTransaction.createMany({ data: movements });
      if (ledger.length > 0) await tx.supplierTransaction.createMany({ data: ledger });

      const costChanges = [...running.entries()]
        .filter(([, state]) => state.costed)
        .map(([productId, state]) => ({
          productId,
          productName: byId.get(productId)?.name ?? '',
          previous: decimalToString(state.firstCost),
          current: decimalToString(state.cost),
        }));

      return {
        batchId: input.batchId,
        replayed: false,
        lines,
        totalCost: decimalToString(total),
        supplierName: supplier?.companyName ?? null,
        costChanges,
      };
    },
    { timeout: 60_000, maxWait: 10_000 },
  );

  if (!outcome.replayed) {
    logger.info(
      { batchId: input.batchId, lines: outcome.lines.length, products: productIds.length, totalCost: outcome.totalCost, supplier: outcome.supplierName, by: actorId },
      'Bulk stock entry recorded',
    );
  }
  return outcome;
}
