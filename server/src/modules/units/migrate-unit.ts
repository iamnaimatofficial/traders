import { BookingStatus, Prisma } from '@prisma/client';
import type { prisma } from '../../config/prisma.js';
import { unprocessable } from '../../utils/app-error.js';

/**
 * Merging one unit into another: what is counted and written in `from` becomes
 * counted and written in `to`. For two names that mean the same thing, such as
 * "pcs" and "pkt".
 *
 * It renames; it never recalculates. No quantity, conversion or price changes,
 * except where two selling units of one product become one. A product on which
 * the two names stand for different amounts is a conflict, and is left alone.
 *
 * Both the dry run and the real one read the same plan, so what is reported is
 * what will happen. Running it a second time finds nothing to do.
 *
 * It takes every product unless `skus` names some. Then only those products and
 * their saved lines move, and the old unit stays on for the others.
 */

export interface UnitMigrationOptions {
  from: string;
  to: string;
  /** False reports what would happen and writes nothing. */
  apply: boolean;
  /** Move everything else, and leave conflicting products exactly as they are. */
  skipConflicts?: boolean;
  /** Only these products. None named means every product. */
  skus?: string[];
}

interface ProductRef {
  id: string;
  name: string;
  sku: string;
}

export interface UnitMigrationReport {
  mode: 'dry-run' | 'apply';
  from: { id: string; name: string };
  to: { id: string; name: string };
  products: (ProductRef & { change: 'base unit' | 'selling unit' })[];
  history: { invoiceLines: number; returnLines: number; stockMovements: number; orderLines: number };
  conflicts: (ProductRef & { reason: string })[];
  /** Products named in `skus` that do not use the old unit now. */
  nothingToChange: ProductRef[];
  /** An apply that conflicts stopped: nothing was written. */
  blocked: boolean;
  /** Whether the old unit is (or would be) switched off, nothing using it any more. */
  oldUnitSwitchedOff: boolean;
  /** The saved lines an apply rewrote, so the change can be traced later. */
  changed: { invoiceItemIds: string[]; stockTransactionIds: string[]; orderItemIds: string[] };
}

type Tx = Prisma.TransactionClient;
type UnitRow = { id: string; name: string; active: boolean };

const ONE = new Prisma.Decimal(1);

async function findUnits(tx: Tx, from: string, to: string): Promise<{ from: UnitRow; to: UnitRow }> {
  const units = await tx.unit.findMany({ select: { id: true, name: true, active: true }, orderBy: { name: 'asc' } });
  const find = (name: string): UnitRow => {
    const wanted = name.trim();
    const found =
      units.find((unit) => unit.name === wanted) ?? units.find((unit) => unit.name.toLowerCase() === wanted.toLowerCase());
    if (!found) {
      throw unprocessable(`There is no unit called "${wanted}". Units: ${units.map((unit) => unit.name).join(', ')}.`);
    }
    return found;
  };

  const pair = { from: find(from), to: find(to) };
  if (pair.from.id === pair.to.id) throw unprocessable(`"${pair.from.name}" and "${to.trim()}" are the same unit.`);
  if (!pair.to.active) {
    throw unprocessable(`"${pair.to.name}" is switched off. Turn it on under Settings → Units first.`);
  }
  return pair;
}

/** The products the SKUs name. One that is not found stops everything: a typing mistake must not go unnoticed. */
async function findChosen(tx: Tx, skus: string[]): Promise<ProductRef[]> {
  const wanted = [...new Set(skus.map((sku) => sku.trim()))];
  const rows = await tx.product.findMany({
    where: { OR: wanted.map((sku) => ({ sku: { equals: sku, mode: 'insensitive' as const } })) },
    select: { id: true, name: true, sku: true },
    orderBy: { name: 'asc' },
  });

  const chosen = new Set<string>();
  const missing: string[] = [];
  for (const sku of wanted) {
    const exact = rows.filter((row) => row.sku === sku);
    const matches = exact.length > 0 ? exact : rows.filter((row) => row.sku.toLowerCase() === sku.toLowerCase());
    if (matches.length > 1) {
      throw unprocessable(`"${sku}" fits more than one product: ${matches.map((row) => row.sku).join(', ')}.`);
    }
    const [match] = matches;
    if (match) chosen.add(match.id);
    else missing.push(sku);
  }
  if (missing.length > 0) throw unprocessable(`No product has this SKU: ${missing.join(', ')}. Nothing was changed.`);
  return rows.filter((row) => chosen.has(row.id));
}

const productSelect = (unitIds: string[]) =>
  ({
    id: true,
    name: true,
    sku: true,
    barcode: true,
    baseUnitId: true,
    units: { where: { unitId: { in: unitIds } } },
  }) satisfies Prisma.ProductSelect;

type ProductRow = Prisma.ProductGetPayload<{ select: ReturnType<typeof productSelect> }>;
type Pack = ProductRow['units'][number];

/** How one product holds the two units. */
function holding(product: ProductRow, from: UnitRow, to: UnitRow) {
  const fromPack = product.units.find((pack) => pack.unitId === from.id);
  const toPack = product.units.find((pack) => pack.unitId === to.id);
  const baseIsFrom = product.baseUnitId === from.id;
  const baseIsTo = product.baseUnitId === to.id;
  return {
    fromPack,
    toPack,
    baseIsFrom,
    baseIsTo,
    /** Base units in one of each, where the product is using it now. */
    fromSize: baseIsFrom ? ONE : fromPack?.active ? fromPack.conversion : null,
    toSize: baseIsTo ? ONE : toPack?.active ? toPack.conversion : null,
  };
}

/** Why this product cannot take the new name, or null when it can. */
async function conflictOf(tx: Tx, product: ProductRow, from: UnitRow, to: UnitRow): Promise<string | null> {
  const { baseIsFrom, baseIsTo, fromSize, toSize } = holding(product, from, to);
  if (!fromSize) return null;

  if (toSize && !fromSize.equals(toSize)) {
    if (baseIsFrom) return `1 ${to.name} is ${toSize.toString()} ${from.name} on this product`;
    if (baseIsTo) return `1 ${from.name} is ${fromSize.toString()} ${to.name} on this product`;
    return `${from.name} holds ${fromSize.toString()} and ${to.name} holds ${toSize.toString()} on this product`;
  }

  // An order not yet confirmed would be read at the new size when it is.
  const waiting = await tx.orderBookingItem.count({
    where: {
      productId: product.id,
      unitId: to.id,
      conversion: { not: fromSize },
      booking: { status: BookingStatus.PENDING, expiresAt: { gt: new Date() } },
    },
  });
  return waiting > 0 ? `a waiting order holds it in an older ${to.name} pack: confirm or delete that order first` : null;
}

/** Whether there is anything to move on this product, and what kind. */
function changeFor(product: ProductRow, from: UnitRow, to: UnitRow): 'base unit' | 'selling unit' | null {
  const { fromPack, toPack, baseIsFrom, baseIsTo } = holding(product, from, to);
  if (baseIsFrom) return 'base unit';
  if (!fromPack) return null;
  // A retired pack is renamed too, unless the new name is already taken on the product.
  return fromPack.active || (!toPack && !baseIsTo) ? 'selling unit' : null;
}

async function moveProduct(tx: Tx, product: ProductRow, from: UnitRow, to: UnitRow): Promise<void> {
  const { fromPack, toPack, baseIsFrom, baseIsTo } = holding(product, from, to);
  let barcodeFree = !product.barcode;

  /** A selling unit that would only repeat the base unit: retired, its barcode kept on the product. */
  const foldIntoBase = async (pack: Pack) => {
    const moveBarcode = barcodeFree && pack.barcode !== null;
    await tx.productUnit.update({
      where: { id: pack.id },
      data: { active: false, ...(moveBarcode ? { barcode: null } : {}) },
    });
    if (moveBarcode) {
      await tx.product.update({ where: { id: product.id }, data: { barcode: pack.barcode } });
      barcodeFree = false;
    }
  };

  if (baseIsFrom) {
    await tx.product.update({ where: { id: product.id }, data: { baseUnitId: to.id } });
    for (const pack of [toPack, fromPack]) if (pack?.active) await foldIntoBase(pack);
    return;
  }
  if (!fromPack) return;

  if (baseIsTo) {
    await foldIntoBase(fromPack);
  } else if (!toPack) {
    await tx.productUnit.update({ where: { id: fromPack.id }, data: { unitId: to.id } });
  } else {
    // A product has one row per unit, so the new unit's row carries what is in use.
    await tx.productUnit.update({ where: { id: fromPack.id }, data: { active: false, barcode: null } });
    await tx.productUnit.update({
      where: { id: toPack.id },
      data: toPack.active
        ? { barcode: toPack.barcode ?? fromPack.barcode }
        : {
            active: true,
            conversion: fromPack.conversion,
            sellingPrice: fromPack.sellingPrice,
            wholesalePrice: fromPack.wholesalePrice,
            barcode: fromPack.barcode ?? toPack.barcode,
          },
    });
  }
}

async function run(tx: Tx, options: UnitMigrationOptions): Promise<UnitMigrationReport> {
  const { from, to } = await findUnits(tx, options.from, options.to);

  const chosen = options.skus?.length ? await findChosen(tx, options.skus) : null;
  const chosenIds = chosen?.map((product) => product.id);

  const found = await tx.product.findMany({
    where: {
      ...(chosenIds ? { id: { in: chosenIds } } : {}),
      OR: [{ baseUnitId: from.id }, { units: { some: { unitId: from.id } } }],
    },
    select: productSelect([from.id, to.id]),
    orderBy: { name: 'asc' },
  });

  const conflicts: UnitMigrationReport['conflicts'] = [];
  const movable: { product: ProductRow; change: 'base unit' | 'selling unit' }[] = [];
  for (const product of found) {
    const reason = await conflictOf(tx, product, from, to);
    if (reason) {
      conflicts.push({ id: product.id, name: product.name, sku: product.sku, reason });
      continue;
    }
    const change = changeFor(product, from, to);
    if (change) movable.push({ product, change });
  }

  // Saved lines carry the unit's name as it was written; a conflicting product's are not touched.
  const others = {
    productId: { notIn: conflicts.map((conflict) => conflict.id), ...(chosenIds ? { in: chosenIds } : {}) },
  };
  const named = { ...others, unitName: { equals: from.name, mode: 'insensitive' as const }, NOT: { unitName: to.name } };
  const ordered = { ...others, OR: [{ unitId: from.id }, { unitName: named.unitName, NOT: named.NOT }] };

  const select = { id: true } as const;
  const [invoiceLines, returnLines, stockMovements, orderLines] = [
    await tx.invoiceItem.findMany({ where: named, select }),
    await tx.salesReturnItem.findMany({ where: named, select }),
    await tx.stockTransaction.findMany({ where: named, select }),
    await tx.orderBookingItem.findMany({ where: ordered, select }),
  ];

  const blocked = options.apply && conflicts.length > 0 && !options.skipConflicts;
  const switchOff = from.active && conflicts.length === 0 && !chosen;
  const writing = options.apply && !blocked;

  if (writing) {
    for (const { product } of movable) await moveProduct(tx, product, from, to);
    await tx.invoiceItem.updateMany({ where: named, data: { unitName: to.name } });
    await tx.salesReturnItem.updateMany({ where: named, data: { unitName: to.name } });
    await tx.stockTransaction.updateMany({ where: named, data: { unitName: to.name } });
    await tx.orderBookingItem.updateMany({ where: { ...others, unitId: from.id }, data: { unitId: to.id, unitName: to.name } });
    await tx.orderBookingItem.updateMany({ where: named, data: { unitName: to.name } });
    if (switchOff) await tx.unit.update({ where: { id: from.id }, data: { active: false } });
  }

  const using = new Set([...movable.map(({ product }) => product.id), ...conflicts.map((conflict) => conflict.id)]);
  const ids = (rows: { id: string }[]) => (writing ? rows.map((row) => row.id) : []);
  return {
    mode: options.apply ? 'apply' : 'dry-run',
    from: { id: from.id, name: from.name },
    to: { id: to.id, name: to.name },
    products: movable.map(({ product, change }) => ({ id: product.id, name: product.name, sku: product.sku, change })),
    history: {
      invoiceLines: invoiceLines.length,
      returnLines: returnLines.length,
      stockMovements: stockMovements.length,
      orderLines: orderLines.length,
    },
    conflicts,
    nothingToChange: (chosen ?? []).filter((product) => !using.has(product.id)),
    blocked,
    oldUnitSwitchedOff: !blocked && switchOff,
    changed: {
      invoiceItemIds: ids(invoiceLines),
      stockTransactionIds: ids(stockMovements),
      orderItemIds: ids(orderLines),
    },
  };
}

/** All of it in one transaction: either every record moves or none does. */
export function migrateUnit(db: typeof prisma, options: UnitMigrationOptions): Promise<UnitMigrationReport> {
  return db.$transaction((tx) => run(tx, options), {
    isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
    maxWait: 10_000,
    timeout: 10 * 60_000,
  });
}
