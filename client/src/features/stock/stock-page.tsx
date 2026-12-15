import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { CircleCheck, History, Layers, Package, PackagePlus, PackageX, TriangleAlert } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';

import { DataTable } from '@/components/ui/data-table';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { formatMoney, formatQuantity, formatShare } from '@/lib/format';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { cn } from '@/lib/cn';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { activeCategoriesQueryKey, fetchActiveCategories } from '@/features/categories/categories.api';
import { STATUS_LABELS, fetchStockLevels, fetchStockSummary, stockQueryKey, stockSummaryQueryKey } from './stock.api';
import type { RecordedPurchase, StockLevel, StockQuery, StockStatus, StockUnitBreakdown } from './stock.api';
import { StockMovementDialog } from './stock-movement-dialog';
import { StockHistoryDialog } from './stock-history-dialog';

const PAGE_SIZE = 15;

const STATUS_TONE: Record<StockStatus, 'success' | 'warning' | 'danger'> = {
  IN_STOCK: 'success',
  LOW_STOCK: 'warning',
  OUT_OF_STOCK: 'danger',
};

/** How many alternates fit beside the figure before the cell stops being scannable. */
const INLINE_UNITS = 2;

/**
 * The same holding in the product's other units, under the base figure.
 *
 * The complaint this answers is a real one: a column reading "42.5" tells a
 * shopkeeper nothing if what they want to know is how many cartons that is. The
 * base unit stays the headline — it is what the threshold and every movement are
 * counted in — and the rest follow it, so the two can never be confused for
 * different holdings.
 *
 * Capped, because a product with six pack sizes would otherwise push the row to
 * three lines and make the whole table harder to read than it was. The rest are
 * counted, and the details dialog lists every one.
 */
function AlternateUnits({ units }: { units: StockUnitBreakdown[] }) {
  // `?? []` rather than a required read: the field was added after this screen
  // shipped, and a page served by an older API build must not blank the table.
  const alternates = (units ?? []).filter((unit) => !unit.isBase);
  if (alternates.length === 0) return null;

  const shown = alternates.slice(0, INLINE_UNITS);
  const hidden = alternates.length - shown.length;

  return (
    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
      {shown.map((unit, index) => (
        <span key={unit.unitId}>
          {index > 0 && ' · '}
          {formatQuantity(unit.quantity)} {unit.name}
        </span>
      ))}
      {hidden > 0 && <span> · +{hidden} more</span>}
    </span>
  );
}

export function StockPage() {
  const navigate = useNavigate();
  const { can } = useSession();
  const canRecord = can(PERMISSIONS.STOCK_RECORD);
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'active' as StockQuery['status'],
    categoryId: 'all',
    stockStatus: 'all' as StockQuery['stockStatus'],
  });

  const [movementOpen, setMovementOpen] = useState(false);
  // What the last recorded movement left on the shelf, as the server reported
  // it. Held here rather than in the dialog because the dialog closes on success.
  const [recorded, setRecorded] = useState<{
    productName: string;
    unit: string;
    resultingStock: string;
    purchase?: RecordedPurchase;
  } | null>(null);
  const [movementProductId, setMovementProductId] = useState<string | undefined>(undefined);
  const [historyFor, setHistoryFor] = useState<StockLevel | null>(null);

  const query: StockQuery = {
    search: debouncedSearch,
    status: filters.status,
    categoryId: filters.categoryId,
    stockStatus: filters.stockStatus,
    page,
    pageSize: PAGE_SIZE,
  };

  const levels = useQuery({
    queryKey: stockQueryKey(query),
    queryFn: ({ signal }) => fetchStockLevels(query, signal),
    placeholderData: keepPreviousData,
  });

  // Counts are aggregated in the database rather than derived from the current
  // page, so they describe the whole catalogue regardless of filters.
  const summary = useQuery({
    queryKey: stockSummaryQueryKey,
    queryFn: ({ signal }) => fetchStockSummary(signal),
  });

  // Undefined until the counts arrive; StatTile renders its placeholder for that.
  const counts = summary.data;

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const categories = useQuery({
    queryKey: activeCategoriesQueryKey,
    queryFn: ({ signal }) => fetchActiveCategories(signal),
    staleTime: 5 * 60_000,
  });

  const openMovement = (productId?: string) => {
    // The previous confirmation is about a movement that is now finished; leaving
    // it up while a new one is being entered invites reading the wrong figure.
    setRecorded(null);
    setMovementProductId(productId);
    setMovementOpen(true);
  };

  const columns: Column<StockLevel>[] = [
    {
      key: 'product',
      header: 'Product',
      render: (row) => (
        <>
          <span className="block font-medium">{row.name}</span>
          <span className="block font-mono text-xs text-muted-foreground">
            {row.sku} · {row.categoryName}
          </span>
        </>
      ),
    },
    {
      key: 'currentStock',
      header: 'On hand',
      align: 'right',
      className: 'tabular',
      render: (row) => (
        <>
          <span className={cn('block font-medium', row.status === 'OUT_OF_STOCK' && 'text-destructive')}>
            {formatQuantity(row.currentStock)}{' '}
            <span className="text-xs font-normal text-muted-foreground">{row.unit}</span>
          </span>
          <AlternateUnits units={row.units} />
        </>
      ),
    },
    {
      key: 'minimumStock',
      priority: 3,
      header: 'Minimum',
      align: 'right',
      className: 'tabular text-muted-foreground',
      // Shows the threshold that was actually applied — the product's own
      // minimum when it has one, otherwise the business-wide fallback.
      render: (row) => formatQuantity(row.effectiveThreshold),
    },
    {
      key: 'status', align: 'center',
      header: 'Status',
      render: (row) => <Badge tone={STATUS_TONE[row.status]}>{STATUS_LABELS[row.status]}</Badge>,
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) => (
        <div className="flex justify-end gap-1">
          <Button size="sm" variant="ghost" onClick={() => setHistoryFor(row)}>
            <History aria-hidden className="h-3.5 w-3.5" />
            {/* Icon only on a phone, where two labelled buttons push the row off screen. */}
            <span className="max-sm:sr-only">History</span>
          </Button>
          {canRecord && (
            <Button size="sm" variant="ghost" onClick={() => openMovement(row.productId)}>
              <PackagePlus aria-hidden className="h-3.5 w-3.5" />
              <span className="max-sm:sr-only">Record</span>
            </Button>
          )}
        </div>
      ),
    },
  ];

  return (
    <>
      <PageHeading
        title="Stock"
        description="Quantities on hand, derived entirely from recorded movements."
        actions={
          canRecord ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => navigate('/stock/bulk-entry')}>
                <Layers aria-hidden className="h-4 w-4" />
                Bulk entry
              </Button>
              <Button size="sm" onClick={() => openMovement(undefined)}>
                <PackagePlus aria-hidden className="h-4 w-4" />
                Record movement
              </Button>
            </div>
          ) : undefined
        }
      />

      {/* These counts describe the whole active catalogue and deliberately ignore the
          filters below — so the caption says so, rather than leaving a reader to
          assume the cards follow what the table is showing. */}
      <KpiBand
        label="Stock totals"
        scope={['Whole catalogue', 'Active products']}
        isPending={summary.isPending}
        isError={summary.isError}
        onRetry={() => void summary.refetch()}
      >
        <KpiCard
          icon={Package}
          tint="indigo"
          label="Active products"
          value={counts?.totalProducts}
          detail="Tracked in stock"
        />
        <KpiCard
          icon={CircleCheck}
          tint="emerald"
          label="In stock"
          value={counts?.inStock}
          detail={counts ? `${formatShare(counts.inStock, counts.totalProducts) ?? '—'} of products` : undefined}
        />
        <KpiCard
          icon={TriangleAlert}
          tint="amber"
          label="Low stock"
          value={counts?.lowStock}
          detail="At or below the reorder level"
          tone={counts && counts.lowStock > 0 ? 'warning' : 'default'}
        />
        <KpiCard
          icon={PackageX}
          tint="rose"
          label="Out of stock"
          value={counts?.outOfStock}
          detail="Nothing left on the shelf"
          tone={counts && counts.outOfStock > 0 ? 'danger' : 'default'}
        />
      </KpiBand>

      {recorded && (
        <Callout tone="success" role="status" className="mb-4">
          Recorded. {recorded.productName} now has {formatQuantity(recorded.resultingStock)} {recorded.unit} on hand.
          {recorded.purchase && (
            // What the purchase did to the money, stated outright: the cost moves on
            // its own, and a price that changes without being mentioned is the kind
            // of thing that gets noticed a month later on a profit report.
            <>
              {' '}
              {recorded.purchase.supplierName
                ? `${formatMoney(recorded.purchase.totalCost, currency)} was added to what you owe ${recorded.purchase.supplierName}. `
                : `Purchase of ${formatMoney(recorded.purchase.totalCost, currency)} recorded. `}
              {recorded.purchase.costPrice !== undefined && (
                <>
                  Cost price is now {formatMoney(recorded.purchase.costPrice, currency)} per {recorded.unit}
                  {recorded.purchase.previousCostPrice !== undefined &&
                    recorded.purchase.costPrice !== recorded.purchase.previousCostPrice &&
                    ` (was ${formatMoney(recorded.purchase.previousCostPrice, currency)})`}
                  .
                </>
              )}
            </>
          )}
        </Callout>
      )}

      <Card>
        <CardHeader
          title="Stock levels"
          description={
            canRecord
              ? 'Recording a movement writes it permanently — quantities are never edited directly.'
              : 'Quantities change through recorded movements and sales. Ask an administrator to record stock.'
          }
        />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search stock"
          placeholder="Search by product name or SKU…"
        >
          <FilterSelect
            label="Filter by stock status"
            value={filters.stockStatus}
            onChange={(event) => setFilter('stockStatus', event.target.value as StockQuery['stockStatus'])}
          >
            <option value="all">All stock levels</option>
            <option value="IN_STOCK">In stock</option>
            <option value="LOW_STOCK">Low stock</option>
            <option value="OUT_OF_STOCK">Out of stock</option>
          </FilterSelect>

          <FilterSelect
            label="Filter by category"
            value={filters.categoryId}
            onChange={(event) => setFilter('categoryId', event.target.value)}
          >
            <option value="all">All categories</option>
            {(categories.data ?? []).map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </FilterSelect>

          <FilterSelect
            label="Filter by product status"
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value as StockQuery['status'])}
          >
            <option value="active">Active products</option>
            <option value="inactive">Inactive products</option>
            <option value="all">All products</option>
          </FilterSelect>
        </ListToolbar>

        <DataTable
          columns={columns}
          rows={levels.data?.data}
          rowKey={(row) => row.productId}
          isPending={levels.isPending}
          isError={levels.isError}
          error={levels.error}
          onRetry={() => void levels.refetch()}
          loadingLabel="Loading stock levels…"
          skeletonRows={8}
          stickyHeader
          scrollLabel="Stock levels, scrollable"
          unit="products"
          meta={levels.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching products' : 'No products yet',
            description: isFiltered
              ? 'Try a different search term or filter.'
              : 'Add a product first, then record the stock you have on hand.',
          }}
        />
      </Card>

      <StockMovementDialog
        open={movementOpen}
        onClose={() => setMovementOpen(false)}
        productId={movementProductId}
        onRecorded={setRecorded}
      />

      <StockHistoryDialog
        open={historyFor !== null}
        onClose={() => setHistoryFor(null)}
        productId={historyFor?.productId ?? null}
        productName={historyFor?.name ?? ''}
      />
    </>
  );
}
