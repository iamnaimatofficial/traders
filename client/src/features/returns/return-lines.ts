import { formatDate, formatMoney, formatQuantity } from '@/lib/format';
import { sellingUnitsOf } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';
import { RETURN_REASONS } from './returns.api';
import type { CreateReturnPayload, Purchase, ReturnReason, ReturnableBill, ReturnableBillItem } from './returns.api';

/**
 * The sums behind the New return page.
 *
 * Worked out in whole paisas and thousandths, the way the server does it. The server works
 * every figure out again and refuses a total that differs, so a paisa here would stop a save.
 */

export interface ReturnLine {
  key: string;
  productId: string;
  unitId: string;
  /** As typed. Blank is nothing counted yet. */
  quantity: string;
  /** A price someone typed. Null follows what the customer paid. */
  typed: string | null;
  reason: ReturnReason | '';
  /** True puts it back on the shelf; false is a loss. */
  restock: boolean;
  /** Set when it was brought in from a bill, and then held to what that bill has left. */
  bill: { id: string; invoiceNumber: string; customerId: string; item: ReturnableBillItem } | null;
}

export interface Pricing {
  products: ReadonlyMap<string, ProductOption>;
  /** What the customer last paid, by product. Null with no customer, or a passer-by. */
  bought: ReadonlyMap<string, Purchase> | null;
  /** What the customer was sold, by product, which is all they can return. Null until it is known. */
  sold: ReadonlyMap<string, Purchase> | null;
}

export interface ReturnUnit {
  unitId: string;
  name: string;
  conversion: string;
  /** What is given back for one. */
  price: string;
}

export interface WorkedLine {
  name: string;
  imagePath: string | null;
  units: ReturnUnit[];
  unit: ReturnUnit;
  /** The name of the unit stock is counted in. */
  baseName: string;
  /** The price in force: the typed one, or what was paid. */
  price: string;
  cents: number;
  baseMilli: number;
  /** What it cost the shop, in paisas. Undefined for someone who may not see costs. */
  costCents: number | undefined;
  /** The most that can be returned in this unit. */
  max: number;
  hint: string;
  warn: boolean;
}

/** Where the goods go. */
export const GOES_TO = [
  { value: 'stock', label: 'Stock' },
  { value: 'loss', label: 'Loss' },
] as const;

/** The ids of a line's fields, so the cursor can be sent to one. */
export const quantityId = (key: string) => `return-quantity-${key}`;
export const reasonId = (key: string) => `return-reason-${key}`;

export type Settle = 'balance' | 'cash' | 'both';

export const toCents = (value: string): number => {
  const amount = Number(value.replace(/,/g, '').trim() || '0');
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : 0;
};
export const toMilli = (value: string): number => {
  const amount = Number(value.trim() || '0');
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 1000) : 0;
};
export const fromCents = (cents: number): string => (cents / 100).toFixed(2);
const fromMilli = (milli: number): string => String(milli / 1000);

/** What is left of a typed number once anything that is not one is gone. */
export const cleanNumber = (value: string, decimals: number): string => {
  const [whole = '', ...rest] = value.replace(/[^\d.]/g, '').split('.');
  return rest.length === 0 ? whole : `${whole}.${rest.join('').slice(0, decimals)}`;
};

const spoils = (reason: ReturnReason | ''): boolean => RETURN_REASONS.some((entry) => entry.value === reason && entry.spoiled);

/** The line with this reason, and where such goods usually go. */
export const withReason = (line: ReturnLine, reason: ReturnReason): ReturnLine => ({ ...line, reason, restock: !spoils(reason) });

export const newLine = (productId: string, unitId: string, reason: ReturnReason | ''): ReturnLine => ({
  key: crypto.randomUUID(),
  productId,
  unitId,
  quantity: '1',
  typed: null,
  reason,
  restock: !spoils(reason),
  bill: null,
});

/** The units a line can be returned in, each with what this customer paid for one. */
function unitsOf(line: ReturnLine, { products, bought }: Pricing): ReturnUnit[] {
  if (line.bill) return line.bill.item.units;
  const product = products.get(line.productId);
  if (!product) return [];
  const prices = bought?.get(line.productId)?.prices;
  return sellingUnitsOf(product).map((unit) => ({
    unitId: unit.unitId,
    name: unit.unitName,
    conversion: unit.conversion,
    price: prices?.[unit.unitId] ?? unit.sellingPrice,
  }));
}

const NO_UNIT: ReturnUnit = { unitId: '', name: '', conversion: '1', price: '0' };

/** Everything the screen says about one line. */
export function work(line: ReturnLine, pricing: Pricing, currency = 'PKR'): WorkedLine {
  const product = pricing.products.get(line.productId);
  const history = pricing.bought?.get(line.productId);
  const sale = line.bill?.item;
  const units = unitsOf(line, pricing);
  const unit = units.find((candidate) => candidate.unitId === line.unitId) ?? units[0] ?? NO_UNIT;
  const baseName = units[0]?.name ?? '';
  const perUnit = toMilli(unit.conversion);

  const quantityMilli = toMilli(line.quantity);
  const baseMilli = Math.round((quantityMilli * perUnit) / 1000);
  const price = line.typed ?? unit.price;
  const leftMilli = sale ? toMilli(sale.left) : 0;
  // All that is left of a bill's line takes what is left of its money.
  const cents =
    sale && line.typed === null && baseMilli > 0 && baseMilli === leftMilli
      ? toCents(sale.leftAmount)
      : Math.round((quantityMilli * toCents(price)) / 1000);
  // The base unit can be a part of one, like 2.5 kg. A carton left whole is a whole number.
  const max = !sale ? Infinity : perUnit === 1000 ? leftMilli / 1000 : Math.floor(leftMilli / perUnit);

  const cost = sale ? sale.cost : (history?.cost ?? product?.purchasePrice);
  const money = (value: string) => formatMoney(value, currency);
  const count = (milli: number) => `${formatQuantity(milli / 1000)} ${baseName}`;

  const say = (): { hint: string; warn: boolean } => {
    const known = sale !== undefined || history !== undefined;
    if (known && line.typed !== null && toCents(line.typed) > toCents(unit.price)) {
      return { hint: `They paid ${money(unit.price)} a ${unit.name}. This is more.`, warn: true };
    }
    if (sale && line.bill) {
      const soldText = `${line.bill.invoiceNumber}: sold ${count(toMilli(sale.sold))}`;
      return { hint: leftMilli < toMilli(sale.sold) ? `${soldText}, ${count(leftMilli)} left to return` : soldText, warn: false };
    }
    if (history) {
      return { hint: `Paid ${money(unit.price)} a ${unit.name} on ${formatDate(history.date)}, bought ${count(toMilli(history.bought))}`, warn: false };
    }
    return { hint: 'List price', warn: false };
  };

  return {
    name: sale?.productName ?? product?.name ?? '',
    imagePath: product?.imagePath ?? null,
    units,
    unit,
    baseName,
    price,
    cents,
    baseMilli,
    costCents: cost === undefined ? undefined : Math.round((baseMilli * Number(cost)) / 10),
    max,
    ...say(),
  };
}

export const NEVER_SOLD = 'Never sold to this customer, so it cannot be returned.';

/**
 * Why lines cannot be returned, by line key: the customer never bought that many.
 *
 * Lines of the same product draw on the same goods, so they are counted down together in the
 * order they stand. The server holds the same rule.
 */
export function refusals(lines: readonly ReturnLine[], pricing: Pricing): Map<string, string> {
  const refused = new Map<string, string>();
  if (!pricing.sold) return refused;
  const taken = new Map<string, number>();
  for (const line of lines) {
    const sold = pricing.sold.get(line.productId);
    if (!sold) {
      refused.set(line.key, NEVER_SOLD);
      continue;
    }
    const { baseMilli, baseName } = work(line, pricing);
    const rest = toMilli(sold.bought) - toMilli(sold.returned);
    const before = taken.get(line.productId) ?? 0;
    taken.set(line.productId, before + baseMilli);
    if (baseMilli === 0 || before + baseMilli <= rest) continue;
    refused.set(
      line.key,
      rest > 0 ? `Only ${formatQuantity(rest / 1000)} ${baseName} sold to this customer and not returned yet.` : 'All they bought has already been returned.',
    );
  }
  return refused;
}

/** The line with this quantity, held to what its bill has left. */
export function withQuantity(line: ReturnLine, quantity: string, pricing: Pricing): ReturnLine {
  const typed = cleanNumber(quantity, 3);
  const { max } = work(line, pricing);
  return { ...line, quantity: Number(typed || '0') > max ? String(max) : typed };
}

export function withUnit(line: ReturnLine, unitId: string, pricing: Pricing): ReturnLine {
  // A typed price was for the old unit.
  const next = { ...line, unitId, typed: null };
  return withQuantity(next, next.quantity, pricing);
}

/** A price typed back to what was paid follows the customer again. */
export function withPrice(line: ReturnLine, price: string, pricing: Pricing): ReturnLine {
  const typed = cleanNumber(price, 2);
  const paid = work({ ...line, typed: null }, pricing).price;
  return { ...line, typed: typed === '' || toCents(typed) === toCents(paid) ? null : typed };
}

/** Adds a line, or adds to the one that already says the same. */
export function addLine(lines: readonly ReturnLine[], line: ReturnLine): ReturnLine[] {
  const same = lines.findIndex(
    (row) =>
      !row.bill &&
      !line.bill &&
      row.productId === line.productId &&
      row.unitId === line.unitId &&
      row.typed === line.typed &&
      row.reason === line.reason &&
      row.restock === line.restock,
  );
  if (same === -1) return [...lines, line];
  return lines.map((row, index) =>
    index === same ? { ...row, quantity: fromMilli(toMilli(row.quantity) + toMilli(line.quantity)) } : row,
  );
}

/** A bill's items that are not on the return yet and have something left. */
export function billLines(bill: ReturnableBill, already: readonly ReturnLine[], reason: ReturnReason | ''): ReturnLine[] {
  const have = new Set(already.map((line) => line.bill?.item.invoiceItemId));
  return bill.items
    .filter((item) => toMilli(item.left) > 0 && !have.has(item.invoiceItemId))
    .map((item) => {
      // In the unit it was sold in, unless less than one of those is left.
      const soldIn = item.units.find((unit) => unit.name === item.unitName && toMilli(unit.conversion) <= toMilli(item.left));
      return {
        ...newLine(item.productId, (soldIn ?? item.units[0])?.unitId ?? '', reason),
        quantity: '',
        bill: { id: bill.id, invoiceNumber: bill.invoiceNumber, customerId: bill.customerId, item },
      };
    });
}

/** Counts everything left on the bills' lines: in the unit it was sold in when that comes out whole. */
export const returnAll = (lines: readonly ReturnLine[]): ReturnLine[] =>
  lines.map((line) => {
    if (!line.bill) return line;
    const { item } = line.bill;
    const left = toMilli(item.left);
    const whole = item.units.find((unit) => unit.name === item.unitName && left % toMilli(unit.conversion) === 0);
    const unit = whole ?? item.units[0];
    if (!unit) return line;
    return {
      ...line,
      unitId: unit.unitId,
      typed: unit.unitId === line.unitId ? line.typed : null,
      quantity: String(left / toMilli(unit.conversion)),
    };
  });

/** One line as the server is sent it. */
export function lineItem(line: ReturnLine, pricing: Pricing): CreateReturnPayload['items'][number] {
  const { unit, price } = work(line, pricing);
  // Anything the server would price differently is said outright.
  const own = line.typed !== null || (!line.bill && !pricing.bought);
  return {
    productId: line.productId,
    unitId: unit.unitId,
    quantity: fromMilli(toMilli(line.quantity)),
    ...(own ? { unitPrice: fromCents(toCents(price)) } : {}),
    ...(line.bill ? { invoiceItemId: line.bill.item.invoiceItemId } : {}),
    reason: line.reason as ReturnReason,
    restock: line.restock,
  };
}

export function settlement(total: number, settle: Settle, cashIn: string): { cash: number; balance: number } {
  const cash = settle === 'cash' ? total : settle === 'both' ? toCents(cashIn) : 0;
  return { cash, balance: total - cash };
}

/** What is wrong with the cash, or nothing. */
export function cashProblem(total: number, settle: Settle, cashIn: string, inHand: number, currency: string): string {
  const { cash } = settlement(total, settle, cashIn);
  if (total === 0) return '';
  if (settle === 'both' && cash === 0) return 'Type how much cash you are giving.';
  if (cash > total) return `The return is only worth ${formatMoney(fromCents(total), currency)}.`;
  if (cash > inHand) return `There is only ${formatMoney(fromCents(inHand), currency)} cash in hand.`;
  return '';
}

/** A passer-by has no account, so they are paid in cash. Told by the customer's name. */
export const isWalkIn = (name: string | undefined): boolean => /^walk[\s-]?in\b/i.test(name ?? '');
