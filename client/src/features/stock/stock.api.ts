import { apiList, apiRequest } from '@/lib/api';
import type { Paginated } from '@/lib/api';

export type StockStatus = 'IN_STOCK' | 'LOW_STOCK' | 'OUT_OF_STOCK';

/** Types a person may post. Sales and reversals come from invoices only. */
export type ManualMovementType = 'OPENING' | 'ENTRY' | 'RETURN' | 'ADJUSTMENT';
export type MovementType = ManualMovementType | 'SALE' | 'REVERSAL';
export type MovementDirection = 'IN' | 'OUT';

/**
 * What is on hand, counted in one of the product's units.
 *
 * The same holding said a second way — a shop that buys in cartons and sells in
 * pieces should not have to divide in its head. The server does the conversion
 * with decimal arithmetic and sends the result; the browser only prints it.
 */
export interface StockUnitBreakdown {
  unitId: string;
  name: string;
  /** Base units in one of this unit. `1` for the base unit itself. */
  conversion: string;
  quantity: string;
  isBase: boolean;
}

export interface StockLevel {
  productId: string;
  name: string;
  sku: string;
  unit: string;
  categoryName: string;
  /** Decimal strings from the server; never re-derived in the browser. */
  currentStock: string;
  minimumStock: string;
  /** The threshold actually applied, so the UI can explain the status. */
  effectiveThreshold: string;
  status: StockStatus;
  active: boolean;
  /** The holding in every unit this product is handled in, base unit first. */
  units: StockUnitBreakdown[];
}

export interface StockSummary {
  totalProducts: number;
  inStock: number;
  lowStock: number;
  outOfStock: number;
}

export interface ProductStockDetail extends StockLevel {
  movementsTotal: string;
  reconciles: boolean;
}

export interface StockMovement {
  id: string;
  productId: string;
  productName: string;
  sku: string;
  unit: string;
  movementType: MovementType;
  direction: MovementDirection;
  /** The movement in base units — what the balance moved by. */
  quantity: string;
  /** The unit it was entered in, as named at the time. */
  enteredUnit: string;
  /** Base units in one entered unit, as it stood at the time. */
  conversion: string;
  /** What was actually entered, counted in enteredUnit. */
  enteredQuantity: string;
  /** Balance immediately after this movement, recorded when it was written. */
  resultingStock: string;
  referenceType: string | null;
  referenceId: string | null;
  notes: string | null;
  /** Cost per entered unit, when the entry was a purchase. */
  unitCost: string | null;
  /** What the entry cost in total — the amount added to the supplier's balance, if one was named. */
  totalCost: string | null;
  supplierName: string | null;
  /** True when the cost is the product's price at migration, not what was paid. */
  costEstimated: boolean;
  createdByName: string;
  createdAt: string;
}

export interface StockQuery {
  search: string;
  status: 'active' | 'inactive' | 'all';
  categoryId: string;
  stockStatus: StockStatus | 'all';
  page: number;
  pageSize: number;
}

export interface MovementsQuery {
  productId: string;
  movementType: MovementType | 'all';
  page: number;
  pageSize: number;
}

export interface CreateMovementPayload {
  productId: string;
  movementType: ManualMovementType;
  direction?: MovementDirection;
  /**
   * Which of the product's units the quantity is counted in. Omitted means the
   * base unit. Only the id is sent — the server reads the conversion from the
   * product, so the browser never decides what a pack is worth.
   */
  unitId?: string;
  quantity: string;
  /**
   * What one unit cost, counted in the unit the quantity is in. Makes a stock
   * entry a purchase; omitted for a plain entry. The total, the supplier's new
   * balance and the product's new cost are all worked out by the server.
   */
  unitCost?: string;
  /** Who it was bought from. Needs a cost, so there is an amount to add to what is owed. */
  supplierId?: string;
  notes: string | null;
}

/** What a priced entry did to the money, as the server committed it. */
export interface RecordedPurchase {
  totalCost: string;
  supplierName: string | null;
  /** The product's cost per base unit after the purchase. */
  /** Both left out for someone who may not see costs. */
  costPrice?: string;
  previousCostPrice?: string;
}

export const stockQueryKey = (query?: Partial<StockQuery>) => ['stock', 'levels', query ?? {}] as const;
export const stockSummaryQueryKey = ['stock', 'summary'] as const;
export const movementsQueryKey = (query?: Partial<MovementsQuery>) => ['stock', 'movements', query ?? {}] as const;
export const productStockQueryKey = (productId: string) => ['stock', 'product', productId] as const;

export const fetchStockLevels = (query: StockQuery, signal?: AbortSignal): Promise<Paginated<StockLevel>> =>
  apiList<StockLevel>('/stock', { signal, query: { ...query } });

export const fetchStockSummary = (signal?: AbortSignal) => apiRequest<StockSummary>('/stock/summary', { signal });

export const fetchMovements = (query: MovementsQuery, signal?: AbortSignal): Promise<Paginated<StockMovement>> =>
  apiList<StockMovement>('/stock/movements', { signal, query: { ...query } });

export const fetchProductStock = (productId: string, signal?: AbortSignal) =>
  apiRequest<ProductStockDetail>(`/stock/${productId}`, { signal });

export const createMovement = (payload: CreateMovementPayload) =>
  apiRequest<{ movementId: string; productId: string; resultingStock: string; purchase?: RecordedPurchase }>('/stock/movements', {
    method: 'POST',
    body: payload,
  });

/** Human labels, kept in one place so the list and the history agree. */
export const MOVEMENT_LABELS: Record<MovementType, string> = {
  OPENING: 'Opening stock',
  ENTRY: 'Stock entry',
  RETURN: 'Customer return',
  ADJUSTMENT: 'Adjustment',
  SALE: 'Sale',
  REVERSAL: 'Reversal',
};

export const STATUS_LABELS: Record<StockStatus, string> = {
  IN_STOCK: 'In stock',
  LOW_STOCK: 'Low stock',
  OUT_OF_STOCK: 'Out of stock',
};

/** One product received in a bulk entry. */
export interface BulkEntryLinePayload {
  productId: string;
  /** Omitted for the product's base unit. */
  unitId?: string;
  quantity: string;
  /** Per unit, in the unit the quantity is counted in. Omitted for stock that simply turned up. */
  unitCost?: string;
}

export interface BulkEntryPayload {
  /** Made when the form opens; sending the same one twice receives the goods once. */
  batchId: string;
  supplierId?: string;
  notes: string | null;
  lines: BulkEntryLinePayload[];
}

export interface BulkEntryLineResult {
  index: number;
  productId: string;
  productName: string;
  quantity: string;
  unitName: string;
  baseQuantity: string;
  baseUnitName: string;
  resultingStock: string;
  totalCost: string | null;
}

export interface BulkEntryResult {
  batchId: string;
  /** True when this delivery had already been recorded and nothing was added now. */
  replayed: boolean;
  lines: BulkEntryLineResult[];
  totalCost: string;
  supplierName: string | null;
  costChanges: { productId: string; productName: string; previous: string; current: string }[];
}

export const createBulkEntry = (payload: BulkEntryPayload) =>
  apiRequest<BulkEntryResult>('/stock/movements/bulk', { method: 'POST', body: payload });

/** The most one delivery may hold; the server refuses more. */
export const BULK_ENTRY_MAX_LINES = 200;
