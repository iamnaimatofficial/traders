import { randomUUID } from 'node:crypto';
import { LedgerEntryType, Prisma, StockDirection, StockMovementType } from '@prisma/client';
import { prisma } from '../../config/prisma.js';
import { logger } from '../../config/logger.js';
import { conflict, notFound, unprocessable } from '../../utils/app-error.js';
import { decimalToString, normaliseDecimalString, toDecimal } from '../../utils/numeric.js';
import { FIXED_DIRECTIONS } from './stock.schema.js';
import type { CreateMovementInput, ListMovementsQuery, ListStockQuery } from './stock.schema.js';

/**
 * Stock service — the only place in the system that changes inventory.
 *
 * Two rules hold everywhere below:
 *
 *  1. Every quantity change writes a `StockTransaction`. `Product.currentStock`
 *     is a cache; the movements are the record. `resultingStock` is captured on
 *     each row so history can be read back without re-deriving a running total.
 *
 *  2. A product row is locked with `SELECT … FOR UPDATE` before it is read and
 *     written. Two concurrent sales of the last unit therefore serialise, and
 *     the second one sees the first one's result rather than a stale figure.
 *     Row locks under READ COMMITTED are used deliberately in preference to a
 *     SERIALIZABLE transaction, which would push spurious retry handling onto
 *     every caller for no extra safety here.
 *
 * Invoices, returns and reversals call `postStockMovements` (or, for a single
 * movement, `postStockTransaction`) inside their own transaction. No other
 * module may write `currentStock`.
 */

type Tx = Prisma.TransactionClient;

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

export interface PostStockInput {
  productId: string;
  /**
   * The movement in BASE units. Canonical decimal string, greater than zero.
   *
   * This is what stock arithmetic uses. Callers that took an entry in another
   * unit — a carton, a dozen, a bag — convert before calling and pass the
   * conversion alongside, so the ledger records both.
   */
  quantity: string;
  /**
   * How the movement was entered, when it was not entered in the base unit.
   *
   * Snapshotted onto the row exactly as an invoice line snapshots its unit, so
   * renaming, retiring or repacking the unit later cannot change what this
   * movement says it moved. Omitted means the base unit at a conversion of 1.
   */
  entered?: { unitName: string; conversion: Prisma.Decimal; quantity: Prisma.Decimal };
  direction: StockDirection;
  movementType: StockMovementType;
  /** What caused the movement, e.g. `INVOICE`, `MANUAL`. */
  referenceType: string;
  /** Identifier of the causing record, when there is one. */
  referenceId?: string | null;
  notes?: string | null;
  createdById: string;
  /**
   * Reversals may need to restore stock to a product deactivated after the
   * original sale. Nothing user-initiated sets this.
   */
  allowInactiveProduct?: boolean;
  /**
   * What this entry cost and who it was bought from — an ENTRY only.
   *
   * Written onto the same row as the movement, in the same statement, so the
   * quantity and the money behind it can never exist apart. Posting the amount
   * to the supplier's ledger and moving the product's cost price are the
   * caller's job (`recordManualMovement`): this primitive only records.
   */
  purchase?: { unitCost: Prisma.Decimal; totalCost: Prisma.Decimal; supplierId: string | null };
}

export interface StockMovementResult {
  movementId: string;
  productId: string;
  resultingStock: string;
}

/**
 * Locks product rows for update, in a stable order.
 *
 * Sorting matters: an invoice touching products A and B must take the locks in
 * the same order as one touching B and A, or the two can deadlock. Callers that
 * move several products should lock them all up front through this function.
 */
export async function lockProducts(tx: Tx, productIds: readonly string[]): Promise<void> {
  const ordered = [...new Set(productIds)].sort();
  if (ordered.length === 0) return;

  await tx.$queryRaw`
    SELECT id FROM "Product"
    WHERE id IN (${Prisma.join(ordered.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY id
    FOR UPDATE
  `;
}

/**
 * Applies one stock movement inside an existing database transaction.
 *
 * This is the primitive every other operation is built from. It never opens its
 * own transaction, so a caller can compose it with invoice and ledger writes and
 * have the whole set roll back together.
 */
export async function postStockTransaction(tx: Tx, input: PostStockInput): Promise<StockMovementResult> {
  const [result] = await postStockMovements(tx, [input]);
  return result!;
}

/**
 * Applies several stock movements inside an existing transaction, in three
 * statements however many there are: one that locks and reads every product,
 * one that writes their new quantities, one that records the movements.
 *
 * Each movement is checked exactly as if it were posted on its own, in the order
 * given, and the first that fails throws before anything is written. A product
 * named twice is checked the second time against what the first left, which is
 * what posting them one by one would have seen.
 *
 * Batched because a sale's lines used to cost five round trips each — lock,
 * read, read the unit, update, insert — and on a database across a network those
 * trips were most of the time a cashier waited for a long order to save.
 */
export async function postStockMovements(tx: Tx, inputs: readonly PostStockInput[]): Promise<StockMovementResult[]> {
  if (inputs.length === 0) return [];

  // Locked in sorted order, as `lockProducts` does, so two callers moving the
  // same products queue rather than deadlock. Read in the same statement, so the
  // figures checked below cannot change before they are written back.
  const ids = [...new Set(inputs.map((input) => input.productId))].sort();
  const rows = await tx.$queryRaw<{ id: string; name: string; active: boolean; stock: string; baseUnitName: string }[]>`
    SELECT p.id, p.name, p.active, p."currentStock"::text AS stock, u.name AS "baseUnitName"
    FROM "Product" p
    JOIN "Unit" u ON u.id = p."baseUnitId"
    WHERE p.id IN (${Prisma.join(ids.map((id) => Prisma.sql`${id}::uuid`))})
    ORDER BY p.id
    FOR UPDATE OF p
  `;
  const products = new Map(rows.map((row) => [row.id, { ...row, stock: toDecimal(row.stock) }]));

  const movements: Prisma.StockTransactionCreateManyInput[] = [];
  const results: StockMovementResult[] = [];

  for (const input of inputs) {
    const quantity = toDecimal(input.quantity);
    if (quantity.lte(0)) {
      throw unprocessable('Stock quantity must be greater than zero.', {
        fieldErrors: { quantity: ['Quantity must be greater than zero.'] },
      });
    }

    const product = products.get(input.productId);
    if (!product) throw notFound('That product was not found.');
    if (!product.active && !input.allowInactiveProduct) {
      throw unprocessable('That product is inactive, so its stock cannot be changed.', {
        fieldErrors: { productId: ['Choose an active product.'] },
      });
    }

    const resultingStock = input.direction === StockDirection.IN ? product.stock.add(quantity) : product.stock.sub(quantity);

    // Stock may never go negative. This is the invariant the row lock exists to
    // protect: without it, two concurrent requests could each pass this check
    // against the same stale figure.
    if (resultingStock.lt(0)) {
      throw conflict(
        `Only ${decimalToString(product.stock)} ${product.baseUnitName} of ${product.name} is available.`,
        'CONFLICT',
        { fieldErrors: { quantity: ['There is not enough stock for this movement.'] } },
      );
    }
    product.stock = resultingStock;

    // Every movement records the unit it was entered in, even a base-unit one:
    // a log where some rows carry their unit and others do not is a log you have
    // to reason about before you can read it.
    const entered = input.entered ?? { unitName: product.baseUnitName, conversion: new Prisma.Decimal(1), quantity };

    // The id is made here rather than by the insert, so each result names its
    // own movement without depending on the order rows come back in.
    const movementId = randomUUID();
    movements.push({
      id: movementId,
      productId: product.id,
      movementType: input.movementType,
      direction: input.direction,
      unitName: entered.unitName,
      conversion: entered.conversion,
      enteredQuantity: entered.quantity,
      quantity,
      resultingStock,
      referenceType: input.referenceType,
      referenceId: input.referenceId ?? null,
      notes: input.notes ?? null,
      createdById: input.createdById,
      unitCost: input.purchase?.unitCost ?? null,
      totalCost: input.purchase?.totalCost ?? null,
      supplierId: input.purchase?.supplierId ?? null,
    });
    results.push({ movementId, productId: product.id, resultingStock: decimalToString(resultingStock) });
  }

  // Each product's last figure is the one it ends on.
  const settled = [...new Set(inputs.map((input) => input.productId))].map((id) => products.get(id)!);
  await tx.$executeRaw`
    UPDATE "Product" AS p
    SET "currentStock" = v.stock, "updatedAt" = NOW()
    FROM (VALUES ${Prisma.join(settled.map((product) => Prisma.sql`(${product.id}::uuid, ${product.stock.toString()}::numeric)`))}) AS v(id, stock)
    WHERE p.id = v.id
  `;
  await tx.stockTransaction.createMany({ data: movements });

  return results;
}

/** Convenience wrapper for an inbound movement. */
export function increaseStock(
  tx: Tx,
  input: Omit<PostStockInput, 'direction'>,
): Promise<StockMovementResult> {
  return postStockTransaction(tx, { ...input, direction: StockDirection.IN });
}

/** Convenience wrapper for an outbound movement. */
export function decreaseStock(
  tx: Tx,
  input: Omit<PostStockInput, 'direction'>,
): Promise<StockMovementResult> {
  return postStockTransaction(tx, { ...input, direction: StockDirection.OUT });
}

/**
 * Opening stock for many brand-new products in one go — the product import.
 *
 * The same two writes `postStockTransaction` makes, the cached quantity and the
 * movement that explains it, done for the whole batch in two statements instead
 * of five per product. That matters on a hosted database, where every statement
 * is a round trip and an import of a few hundred products would otherwise take
 * minutes.
 *
 * It does not lock, because it cannot need to: the products were created a moment
 * ago in this same transaction, so nobody else can see them. What it does check is
 * that each one is still at zero — if any row is not, something other than a fresh
 * import is going on, and the whole batch is refused rather than overwriting a
 * real quantity.
 */
export async function postOpeningStockBatch(
  tx: Tx,
  entries: readonly { productId: string; quantity: Prisma.Decimal; unitName: string }[],
  actorId: string,
  notes: string,
): Promise<void> {
  if (entries.length === 0) return;

  const values = entries.map((entry) => Prisma.sql`(${entry.productId}::uuid, ${entry.quantity.toString()}::numeric)`);
  const updated = await tx.$executeRaw`
    UPDATE "Product" AS p
    SET "currentStock" = v.quantity, "updatedAt" = NOW()
    FROM (VALUES ${Prisma.join(values)}) AS v(id, quantity)
    WHERE p.id = v.id AND p."currentStock" = 0
  `;
  if (updated !== entries.length) {
    throw conflict('Opening stock could only be set on products that hold none. Nothing was imported.');
  }

  await tx.stockTransaction.createMany({
    data: entries.map((entry) => ({
      productId: entry.productId,
      movementType: StockMovementType.OPENING,
      direction: StockDirection.IN,
      unitName: entry.unitName,
      conversion: new Prisma.Decimal(1),
      enteredQuantity: entry.quantity,
      quantity: entry.quantity,
      resultingStock: entry.quantity,
      referenceType: 'IMPORT',
      notes,
      createdById: actorId,
    })),
  });
}

/** Current cached quantity for a product. */
export async function getCurrentStock(productId: string, client: Tx | typeof prisma = prisma): Promise<string> {
  const product = await client.product.findUnique({ where: { id: productId }, select: { currentStock: true } });
  if (!product) throw notFound('That product was not found.');
  return decimalToString(product.currentStock);
}

/**
 * Works out what a typed quantity means in base units.
 *
 * A product is counted in one base unit and may be handled in any number of
 * others — a carton of 24, a box of 12, a dozen, a bag. Whichever the person
 * chose, stock is only ever moved in the base unit, so the entry is converted
 * here and both figures are handed on: the base amount for the arithmetic, and
 * the entry itself for the record.
 *
 * The conversion comes from the product, never from the request. A client that
 * could name its own conversion could move any quantity it liked by claiming a
 * carton holds a thousand.
 *
 * A retired pack is refused. Its row survives so old movements still read, which
 * is exactly why it stays reachable by id and has to be rejected explicitly.
 */
async function resolveEnteredUnit(tx: Tx, productId: string, unitId: string | undefined, quantity: string): Promise<EnteredUnit> {
  const product = await tx.product.findUnique({
    where: { id: productId },
    select: {
      baseUnitId: true,
      baseUnit: { select: { name: true } },
      units: { where: { active: true }, select: { unitId: true, conversion: true, unit: { select: { name: true } } } },
    },
  });
  if (!product) throw notFound('That product was not found.');

  const entered = convertEntered(product, unitId, quantity);
  if (!entered) {
    throw unprocessable('That product is not handled in that unit.', {
      fieldErrors: { unitId: ['Choose one of the product’s units.'] },
    });
  }
  return entered;
}

export interface EnteredUnit {
  unitName: string;
  conversion: Prisma.Decimal;
  quantity: Prisma.Decimal;
  baseQuantity: Prisma.Decimal;
}

/** What a product needs to say how it is packed. */
export interface ProductPacking {
  baseUnitId: string;
  baseUnit: { name: string };
  /** Active selling units only: a retired pack is not one a delivery can arrive in. */
  units: { unitId: string; conversion: Prisma.Decimal; unit: { name: string } }[];
}

/**
 * The arithmetic of "what is this typed quantity in base units?", with no database.
 *
 * Shared by the one-product entry and the bulk entry so the two cannot disagree
 * about what a carton is worth. Returns null when the product is not handled in
 * that unit, and leaves the caller to say so in its own words.
 */
export function convertEntered(packing: ProductPacking, unitId: string | undefined, quantity: string): EnteredUnit | null {
  const entered = toDecimal(quantity);

  // No unit, or the base unit itself: the number is already in base units.
  if (!unitId || unitId === packing.baseUnitId) {
    return { unitName: packing.baseUnit.name, conversion: new Prisma.Decimal(1), quantity: entered, baseQuantity: entered };
  }

  const unit = packing.units.find((candidate) => candidate.unitId === unitId);
  if (!unit) return null;

  return {
    unitName: unit.unit.name,
    conversion: unit.conversion,
    quantity: entered,
    // Three decimal places, matching the column and the sale path, so a
    // fractional conversion cannot smuggle in precision the column cannot hold.
    baseQuantity: entered.mul(unit.conversion).toDecimalPlaces(3),
  };
}
/**
 * The product's cost after a purchase, by weighted average.
 *
 *     (stock on hand × current cost  +  what this purchase cost)
 *     ───────────────────────────────────────────────────────────
 *               stock on hand  +  quantity bought
 *
 * so 100 bags at 2,000 plus 50 bags bought for 115,000 (2,300 each) is
 * (200,000 + 115,000) / 150 = 2,100 — the cost of a bag from the whole shelf,
 * not just of the last delivery.
 *
 * The purchase enters as its *total*, never as a per-unit figure multiplied
 * back up: the total is the money that was actually paid and is already
 * rounded to the cent, so using it means the average is not rounded twice.
 *
 * Stock on hand is floored at zero. It cannot be negative here — the stock
 * invariant forbids it — but a corrupted cache must not turn a purchase into a
 * negative-weight average that makes the cost swing the wrong way.
 *
 * Rounded to the cent because `Product.purchasePrice` is stored to the cent,
 * per base unit. For a product bought in cartons and sold in pieces that is a
 * rounding of at most half a cent per piece — the column's own resolution, and
 * not something this function can improve.
 */
export function weightedAverageCost(
  onHand: Prisma.Decimal,
  currentCost: Prisma.Decimal,
  quantityBought: Prisma.Decimal,
  totalCost: Prisma.Decimal,
): Prisma.Decimal {
  const held = onHand.gt(0) ? onHand : new Prisma.Decimal(0);
  return held.mul(currentCost).add(totalCost).div(held.add(quantityBought)).toDecimalPlaces(2);
}

export interface RecordedPurchase {
  /** What was paid in total, as posted to the ledger and stored on the movement. */
  totalCost: string;
  /** The supplier whose balance went up, or null for a purchase with no supplier. */
  supplierName: string | null;
  /** The product's cost per base unit after this purchase. */
  costPrice: string;
  /** … and before it, so the change is visible rather than silent. */
  previousCostPrice: string;
}

export type RecordMovementResult = StockMovementResult & {
  movementType: StockMovementType;
  direction: StockDirection;
  /** Present only when the entry was a priced purchase. */
  purchase?: RecordedPurchase;
};

/**
 * Records a movement entered by a person, in its own transaction.
 *
 * The direction is derived from the movement type rather than taken from the
 * request, except for adjustments where both directions are legitimate.
 *
 * ## A priced stock entry is a purchase
 *
 * When an ENTRY carries a unit cost, three things happen together or not at all:
 * the stock goes up and the movement records what it cost; the total is posted
 * to the supplier's ledger, if one was named; and the product's cost price moves
 * to the weighted average. They share this transaction, so a purchase can never
 * leave stock received but unpaid for, or owed but never received.
 *
 * An ENTRY with no cost is exactly what it always was.
 */
export async function recordManualMovement(
  input: CreateMovementInput,
  actorId: string,
): Promise<RecordMovementResult> {
  const fixed = FIXED_DIRECTIONS[input.movementType];
  const direction = fixed ?? input.direction;
  if (!direction) {
    throw unprocessable('Choose whether this adjustment increases or decreases stock.', {
      fieldErrors: { direction: ['Choose a direction.'] },
    });
  }

  const result = await prisma.$transaction(async (tx): Promise<{ posted: StockMovementResult; purchase?: RecordedPurchase }> => {
    // The product is locked before the opening-stock check reads anything, for
    // the same reason the negative-stock guard is: a check that runs outside the
    // transaction is advisory. This one used to run on the global client before
    // the transaction opened, so two concurrent opening entries could both count
    // zero and both be written, leaving a product whose history claims two
    // different starting points.
    //
    // The lock is what makes it binding. `postStockTransaction` takes the same
    // lock again below, which costs nothing — the transaction already holds it.
    await lockProducts(tx, [input.productId]);

    // Opening stock is a one-off: allowing a second one would let a product's
    // history claim two different starting points.
    if (input.movementType === StockMovementType.OPENING) {
      const existing = await tx.stockTransaction.count({
        where: { productId: input.productId, movementType: StockMovementType.OPENING },
      });
      if (existing > 0) {
        throw conflict('This product already has an opening stock entry. Use a stock entry or adjustment instead.', 'CONFLICT', {
          fieldErrors: { movementType: ['Opening stock has already been recorded for this product.'] },
        });
      }
    }

    // The entered unit is resolved from the product's own packing, never from
    // the request: the client sends which unit, the server decides what it is
    // worth. A conversion supplied by the browser would let anyone move any
    // quantity of stock by claiming a carton holds a thousand.
    const entered = await resolveEnteredUnit(tx, input.productId, input.unitId, input.quantity);

    // A cost makes the entry a purchase. The schema has already refused a cost
    // on any other movement type, so this is the only place one can arrive.
    const unitCost = input.unitCost ? toDecimal(input.unitCost) : null;
    let purchase: PostStockInput['purchase'];
    let supplier: { id: string; companyName: string } | null = null;
    let before: { currentStock: Prisma.Decimal; purchasePrice: Prisma.Decimal; name: string } | null = null;

    if (unitCost) {
      // The cost is per the unit the stock was entered in — a carton — so the
      // total is the number of cartons times the price of one, rounded to the
      // cent once. That total is what is stored, posted and averaged.
      const totalCost = entered.quantity.mul(unitCost).toDecimalPlaces(2);
      if (totalCost.lte(0)) {
        throw unprocessable('That quantity and cost come to nothing.', {
          fieldErrors: { unitCost: ['The total cost rounds to zero. Check the quantity and the cost.'] },
        });
      }

      if (input.supplierId) {
        // Read inside the transaction so a supplier deactivated a moment ago
        // cannot slip a purchase past the check — the same rule a payment follows.
        const found = await tx.supplier.findUnique({
          where: { id: input.supplierId },
          select: { id: true, companyName: true, active: true },
        });
        if (!found) throw notFound('That supplier was not found.');
        if (!found.active) {
          throw unprocessable('That supplier is inactive, so a purchase cannot be recorded against them.', {
            fieldErrors: { supplierId: ['Choose an active supplier.'] },
          });
        }
        supplier = { id: found.id, companyName: found.companyName };
      }

      // The product is already locked above, so what is read here is what the
      // movement below will be applied to — not a figure a concurrent sale can
      // change between the read and the write.
      before = await tx.product.findUnique({
        where: { id: input.productId },
        select: { currentStock: true, purchasePrice: true, name: true },
      });

      purchase = { unitCost, totalCost, supplierId: supplier?.id ?? null };
    }

    const posted = await postStockTransaction(tx, {
      productId: input.productId,
      quantity: decimalToString(entered.baseQuantity),
      entered: { unitName: entered.unitName, conversion: entered.conversion, quantity: entered.quantity },
      direction,
      movementType: input.movementType,
      referenceType: 'MANUAL',
      referenceId: null,
      notes: input.notes ?? null,
      createdById: actorId,
      ...(purchase ? { purchase } : {}),
    });

    if (!purchase || !before) return { posted };

    // What the supplier is now owed. A purchase is the supplier's invoice to the
    // shop, so it is an INVOICE entry that raises the balance — the mirror of a
    // payment, which lowers it — and it points back at the movement so the
    // ledger line can always be traced to the stock it bought.
    if (supplier) {
      await tx.supplierTransaction.create({
        data: {
          supplierId: supplier.id,
          type: LedgerEntryType.INVOICE,
          amount: purchase.totalCost,
          referenceType: 'PURCHASE',
          referenceId: posted.movementId,
          notes: `Purchase · ${before.name} · ${decimalToString(entered.quantity)} ${entered.unitName}`,
          createdById: actorId,
        },
      });
    }

    const newCost = weightedAverageCost(before.currentStock, before.purchasePrice, entered.baseQuantity, purchase.totalCost);
    // Future sales only. Every past invoice line keeps the cost it was sold at,
    // so moving this price can never rewrite the profit already reported.
    await tx.product.update({ where: { id: input.productId }, data: { purchasePrice: newCost } });

    return {
      posted,
      purchase: {
        totalCost: decimalToString(purchase.totalCost),
        supplierName: supplier?.companyName ?? null,
        costPrice: decimalToString(newCost),
        previousCostPrice: decimalToString(before.purchasePrice),
      } satisfies RecordedPurchase,
    };
  });

  logger.info(
    {
      productId: input.productId,
      movementType: input.movementType,
      direction,
      quantity: input.quantity,
      ...(result.purchase ? { purchase: { totalCost: result.purchase.totalCost, supplier: result.purchase.supplierName } } : {}),
      by: actorId,
    },
    'Stock movement recorded',
  );

  return {
    ...result.posted,
    movementType: input.movementType,
    direction,
    ...(result.purchase ? { purchase: result.purchase } : {}),
  };
}

/**
 * Derives the display status for a product.
 *
 * The threshold is the product's own minimum stock when it has one, otherwise
 * the business-wide fallback. The SQL in `listStockLevels` mirrors this exactly;
 * an integration test asserts the two agree so they cannot drift apart.
 */
export function deriveStockStatus(
  currentStock: Prisma.Decimal | string,
  minimumStock: Prisma.Decimal | string,
  businessThreshold: Prisma.Decimal | string,
): StockStatus {
  const current = toDecimal(String(currentStock));
  const minimum = toDecimal(String(minimumStock));
  const fallback = toDecimal(String(businessThreshold));

  if (current.lte(0)) return 'OUT_OF_STOCK';
  const threshold = minimum.gt(0) ? minimum : fallback;
  return current.lte(threshold) ? 'LOW_STOCK' : 'IN_STOCK';
}

export async function businessLowStockThreshold(): Promise<string> {
  const business = await prisma.business.findFirst({ select: { lowStockThreshold: true } });
  return decimalToString(business?.lowStockThreshold ?? new Prisma.Decimal(0));
}

/**
 * What is on hand, counted in one of the product's units.
 *
 * Stock is held in base units and nothing changes that: this is the same
 * quantity said a second way, for a shopkeeper who buys in tons, counts in kilos
 * and sells in grams and should not have to do the division in their head.
 */
export interface StockUnitView {
  unitId: string;
  name: string;
  /** Base units in one of this unit. `1` for the base unit itself. */
  conversion: string;
  /** What is on hand, counted in this unit. */
  quantity: string;
  isBase: boolean;
}

export interface StockLevelView {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  categoryName: string;
  currentStock: string;
  minimumStock: string;
  /** The threshold actually applied, so the UI can explain the status. */
  effectiveThreshold: string;
  status: StockStatus;
  active: boolean;
  /** The same quantity in every unit this product is handled in, base first. */
  units: StockUnitView[];
}

interface PackUnitRow {
  unitId: string;
  name: string;
  conversion: Prisma.Decimal;
}

/**
 * The quantity on hand, expressed in each of a product's units.
 *
 * Derived here rather than in the browser for the reason every other quantity
 * is: dividing a decimal by a conversion in JavaScript floating point is how
 * "1.25 ton" becomes "1.2499999999999998". The base unit comes first, because
 * that is what stock is actually counted in and what every other figure on the
 * screen — the threshold, the movements, the reorder status — refers to.
 *
 * The converted figures are rounded to three places, matching the scale stock
 * itself is stored at. That makes them a *view* of the holding, not a second
 * record of it: a pack quantity may not multiply back to the base figure
 * exactly, and the base figure is the one that is true.
 */
export function unitBreakdown(
  currentStock: Prisma.Decimal,
  base: { id: string; name: string },
  packs: readonly PackUnitRow[],
): StockUnitView[] {
  return [
    {
      unitId: base.id,
      name: base.name,
      conversion: '1',
      quantity: decimalToString(currentStock),
      isBase: true,
    },
    // A zero or negative conversion cannot be divided by and should not exist;
    // skipped rather than allowed to produce an infinity on a stock screen.
    ...packs
      .filter((pack) => pack.conversion.gt(0))
      .map((pack) => ({
        unitId: pack.unitId,
        name: pack.name,
        conversion: decimalToString(pack.conversion),
        quantity: decimalToString(currentStock.div(pack.conversion).toDecimalPlaces(3)),
        isBase: false,
      })),
  ];
}

/**
 * The active pack units for a set of products, grouped by product.
 *
 * One query for the whole page rather than one per row. Inactive pack sizes are
 * left out: a retired pack is no longer a way this shop handles the goods, and
 * showing a holding in it would invite recording one.
 */
async function packUnitsFor(productIds: readonly string[]): Promise<Map<string, PackUnitRow[]>> {
  const grouped = new Map<string, PackUnitRow[]>();
  if (productIds.length === 0) return grouped;

  const rows = await prisma.productUnit.findMany({
    where: { productId: { in: [...productIds] }, active: true },
    select: { productId: true, unitId: true, conversion: true, unit: { select: { name: true } } },
    // Smallest pack first, so a list reads from the finest measure upwards.
    orderBy: { conversion: 'asc' },
  });

  for (const row of rows) {
    const existing = grouped.get(row.productId);
    const pack = { unitId: row.unitId, name: row.unit.name, conversion: row.conversion };
    if (existing) existing.push(pack);
    else grouped.set(row.productId, [pack]);
  }

  return grouped;
}

interface RawStockLevelRow {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  baseUnitId: string;
  categoryName: string;
  currentStock: string;
  minimumStock: string;
  effectiveThreshold: string;
  status: StockStatus;
  active: boolean;
}

/**
 * Stock levels, filtered and paginated in PostgreSQL.
 *
 * Raw SQL is used because the status compares two columns against each other
 * with a fallback, which Prisma's query API cannot express. Doing it in the
 * database keeps filtering and pagination consistent — the alternative, loading
 * every product to classify it in Node, is exactly what the plan forbids.
 * Decimals are cast to text in the query so nothing is re-parsed as a float.
 */
export async function listStockLevels(query: ListStockQuery): Promise<{ rows: StockLevelView[]; total: number }> {
  const threshold = await businessLowStockThreshold();

  const effectiveThreshold = Prisma.sql`CASE WHEN p."minimumStock" > 0 THEN p."minimumStock" ELSE ${threshold}::numeric END`;
  const status = Prisma.sql`
    CASE
      WHEN p."currentStock" <= 0 THEN 'OUT_OF_STOCK'
      WHEN p."currentStock" <= ${effectiveThreshold} THEN 'LOW_STOCK'
      ELSE 'IN_STOCK'
    END`;

  const conditions: Prisma.Sql[] = [Prisma.sql`TRUE`];
  if (query.search) {
    const term = `%${query.search}%`;
    conditions.push(Prisma.sql`(p.name ILIKE ${term} OR p.sku ILIKE ${term})`);
  }
  if (query.status !== 'all') conditions.push(Prisma.sql`p.active = ${query.status === 'active'}`);
  if (query.categoryId !== 'all') conditions.push(Prisma.sql`p."categoryId" = ${query.categoryId}::uuid`);
  if (query.stockStatus !== 'all') conditions.push(Prisma.sql`${status} = ${query.stockStatus}`);
  const where = Prisma.join(conditions, ' AND ');

  const rows = await prisma.$queryRaw<RawStockLevelRow[]>`
    SELECT
      p.id::text            AS "productId",
      p.name                AS "name",
      p.sku                 AS "sku",
      u.name                AS "unit",
      u.id::text            AS "baseUnitId",
      c.name                AS "categoryName",
      p."currentStock"::text AS "currentStock",
      p."minimumStock"::text AS "minimumStock",
      (${effectiveThreshold})::text AS "effectiveThreshold",
      ${status}             AS "status",
      p.active              AS "active"
    FROM "Product" p
    JOIN "Category" c ON c.id = p."categoryId"
    JOIN "Unit" u ON u.id = p."baseUnitId"
    WHERE ${where}
    ORDER BY p.active DESC, p.name ASC
    LIMIT ${query.pageSize} OFFSET ${(query.page - 1) * query.pageSize}
  `;

  const [{ count }] = await prisma.$queryRaw<[{ count: number }]>`
    SELECT COUNT(*)::int AS "count"
    FROM "Product" p
    JOIN "Category" c ON c.id = p."categoryId"
    WHERE ${where}
  `;

  const packs = await packUnitsFor(rows.map((row) => row.productId));

  // Raw SQL renders NUMERIC with the column's scale (100.000); the rest of
  // the API uses canonical decimals (100). Normalised here so one contract holds.
  const normalised = rows.map(({ baseUnitId, ...row }) => {
    const currentStock = normaliseDecimalString(row.currentStock);
    return {
      ...row,
      currentStock,
      minimumStock: normaliseDecimalString(row.minimumStock),
      effectiveThreshold: normaliseDecimalString(row.effectiveThreshold),
      units: unitBreakdown(toDecimal(currentStock), { id: baseUnitId, name: row.unit }, packs.get(row.productId) ?? []),
    };
  });

  return { rows: normalised, total: count };
}

export interface StockSummary {
  totalProducts: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
}

/** Counts by status across active products. Aggregated in the database. */
export async function getStockSummary(): Promise<StockSummary> {
  const threshold = await businessLowStockThreshold();
  const effectiveThreshold = Prisma.sql`CASE WHEN p."minimumStock" > 0 THEN p."minimumStock" ELSE ${threshold}::numeric END`;

  const [summary] = await prisma.$queryRaw<[StockSummary]>`
    SELECT
      COUNT(*)::int AS "totalProducts",
      COUNT(*) FILTER (WHERE p."currentStock" > ${effectiveThreshold})::int AS "inStock",
      COUNT(*) FILTER (WHERE p."currentStock" > 0 AND p."currentStock" <= ${effectiveThreshold})::int AS "lowStock",
      COUNT(*) FILTER (WHERE p."currentStock" <= 0)::int AS "outOfStock"
    FROM "Product" p
    WHERE p.active = true
  `;

  return summary;
}

export interface ProductStockDetail extends StockLevelView {
  /** Sum of every recorded movement, used to prove the cache is trustworthy. */
  movementsTotal: string;
  reconciles: boolean;
}

/**
 * Stock for one product, together with a reconciliation of the cached figure
 * against its movement history. If these ever disagree, the cache is wrong and
 * the movements are the truth.
 */
export async function getProductStock(productId: string): Promise<ProductStockDetail> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: {
      id: true,
      name: true,
      sku: true,
      active: true,
      currentStock: true,
      minimumStock: true,
      category: { select: { name: true } },
      baseUnit: { select: { id: true, name: true } },
      units: {
        where: { active: true },
        select: { unitId: true, conversion: true, unit: { select: { name: true } } },
        orderBy: { conversion: 'asc' },
      },
    },
  });
  if (!product) throw notFound('That product was not found.');

  const threshold = await businessLowStockThreshold();
  const effective = product.minimumStock.gt(0) ? product.minimumStock : toDecimal(threshold);

  const [totals] = await prisma.$queryRaw<[{ total: string }]>`
    SELECT COALESCE(SUM(CASE WHEN direction = 'IN' THEN quantity ELSE -quantity END), 0)::text AS "total"
    FROM "StockTransaction"
    WHERE "productId" = ${productId}::uuid
  `;

  const movementsTotal = toDecimal(totals.total);

  return {
    productId: product.id,
    name: product.name,
    sku: product.sku,
    unit: product.baseUnit.name,
    categoryName: product.category.name,
    currentStock: decimalToString(product.currentStock),
    minimumStock: decimalToString(product.minimumStock),
    effectiveThreshold: decimalToString(effective),
    status: deriveStockStatus(product.currentStock, product.minimumStock, threshold),
    active: product.active,
    units: unitBreakdown(
      product.currentStock,
      { id: product.baseUnit.id, name: product.baseUnit.name },
      product.units.map((pack) => ({ unitId: pack.unitId, name: pack.unit.name, conversion: pack.conversion })),
    ),
    movementsTotal: decimalToString(movementsTotal),
    reconciles: movementsTotal.equals(product.currentStock),
  };
}

export interface StockMovementView {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  /** The product's base unit — what quantity and resultingStock are counted in. */
  unit: string;
  movementType: StockMovementType;
  direction: StockDirection;
  /** The movement in base units. */
  quantity: string;
  /** The unit it was entered in, as named at the time. */
  enteredUnit: string;
  /** Base units in one entered unit, as it stood at the time. */
  conversion: string;
  /** What was actually entered, counted in enteredUnit. */
  enteredQuantity: string;
  /** Balance immediately after this movement, captured when it was written. */
  resultingStock: string;
  referenceType: string | null;
  referenceId: string | null;
  notes: string | null;
  /** Cost per entered unit, when the entry was a purchase. */
  unitCost: string | null;
  /** What the entry cost in total — the amount posted to the supplier, if one was named. */
  totalCost: string | null;
  supplierName: string | null;
  /** True when the cost is the product's price at migration, not what was paid. */
  costEstimated: boolean;
  createdByName: string;
  createdAt: Date;
}

/**
 * Movement history, newest first. Serves both the per-product view and the
 * whole-catalogue log by making `productId` an optional filter.
 */
export async function listMovements(
  query: ListMovementsQuery,
): Promise<{ rows: StockMovementView[]; total: number }> {
  const where: Prisma.StockTransactionWhereInput = {
    ...(query.productId === 'all' ? {} : { productId: query.productId }),
    ...(query.movementType === 'all' ? {} : { movementType: query.movementType }),
  };

  const [rows, total] = await prisma.$transaction([
    prisma.stockTransaction.findMany({
      where,
      select: {
        id: true,
        productId: true,
        movementType: true,
        direction: true,
        unitName: true,
        conversion: true,
        enteredQuantity: true,
        quantity: true,
        resultingStock: true,
        referenceType: true,
        referenceId: true,
        notes: true,
        unitCost: true,
        totalCost: true,
        costEstimated: true,
        createdAt: true,
        product: { select: { name: true, sku: true, baseUnit: { select: { name: true } } } },
        createdBy: { select: { name: true } },
        supplier: { select: { companyName: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: (query.page - 1) * query.pageSize,
      take: query.pageSize,
    }),
    prisma.stockTransaction.count({ where }),
  ]);

  return {
    rows: rows.map((row) => ({
      id: row.id,
      productId: row.productId,
      productName: row.product.name,
      sku: row.product.sku,
      unit: row.product.baseUnit.name,
      movementType: row.movementType,
      direction: row.direction,
      quantity: decimalToString(row.quantity),
      enteredUnit: row.unitName,
      conversion: decimalToString(row.conversion),
      enteredQuantity: decimalToString(row.enteredQuantity),
      resultingStock: decimalToString(row.resultingStock),
      referenceType: row.referenceType,
      referenceId: row.referenceId,
      notes: row.notes,
      unitCost: row.unitCost === null ? null : decimalToString(row.unitCost),
      totalCost: row.totalCost === null ? null : decimalToString(row.totalCost),
      supplierName: row.supplier?.companyName ?? null,
      costEstimated: row.costEstimated,
      createdByName: row.createdBy.name,
      createdAt: row.createdAt,
    })),
    total,
  };
}
