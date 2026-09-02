import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { History, PackagePlus } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/field';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { formatQuantity } from '@/lib/format';
import { cn } from '@/lib/cn';
import { useSession } from '@/features/auth/session';
import { activeCategoriesQueryKey, fetchActiveCategories } from '@/features/categories/categories.api';
import {
  STATUS_LABELS,
  fetchStockLevels,
  fetchStockSummary,
  stockQueryKey,
  stockSummaryQueryKey,
} from './stock.api';
import type { StockLevel, StockQuery, StockStatus } from './stock.api';
import { StockMovementDialog } from './stock-movement-dialog';
import { StockHistoryDialog } from './stock-history-dialog';

const PAGE_SIZE = 15;

const STATUS_TONE: Record<StockStatus, 'success' | 'warning' | 'danger'> = {
  IN_STOCK: 'success',
  LOW_STOCK: 'warning',
  OUT_OF_STOCK: 'danger',
};

export function StockPage() {
  const { isAdmin } = useSession();
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'active' as StockQuery['status'],
    categoryId: 'all',
    stockStatus: 'all' as StockQuery['stockStatus'],
  });

  const [movementOpen, setMovementOpen] = useState(false);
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

  const categories = useQuery({
    queryKey: activeCategoriesQueryKey,
    queryFn: ({ signal }) => fetchActiveCategories(signal),
    staleTime: 5 * 60_000,
  });

  const openMovement = (productId?: string) => {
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
        <span className={cn('font-medium', row.status === 'OUT_OF_STOCK' && 'text-destructive')}>
          {formatQuantity(row.currentStock)} <span className="text-xs font-normal text-muted-foreground">{row.unit}</span>
        </span>
      ),
    },
    {
      key: 'minimumStock',
      header: 'Minimum',
      align: 'right',
      className: 'tabular text-muted-foreground',
      // Shows the threshold that was actually applied — the product's own
      // minimum when it has one, otherwise the business-wide fallback.
      render: (row) => formatQuantity(row.effectiveThreshold),
    },
    {
      key: 'status',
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
            History
          </Button>
          {isAdmin && (
            <Button size="sm" variant="ghost" onClick={() => openMovement(row.productId)}>
              <PackagePlus aria-hidden className="h-3.5 w-3.5" />
              Record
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
          isAdmin ? (
            <Button size="sm" onClick={() => openMovement(undefined)}>
              <PackagePlus aria-hidden className="h-4 w-4" />
              Record movement
            </Button>
          ) : undefined
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <SummaryTile label="Active products" value={summary.data?.totalProducts} loading={summary.isPending} />
        <SummaryTile label="In stock" value={summary.data?.inStock} loading={summary.isPending} tone="success" />
        <SummaryTile label="Low stock" value={summary.data?.lowStock} loading={summary.isPending} tone="warning" />
        <SummaryTile label="Out of stock" value={summary.data?.outOfStock} loading={summary.isPending} tone="danger" />
      </div>

      <Card>
        <CardHeader
          title="Stock levels"
          description={
            isAdmin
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
          <Select
            value={filters.stockStatus}
            onChange={(event) => setFilter('stockStatus', event.target.value as StockQuery['stockStatus'])}
            className="h-9 w-auto text-sm"
            aria-label="Filter by stock status"
          >
            <option value="all">All stock levels</option>
            <option value="IN_STOCK">In stock</option>
            <option value="LOW_STOCK">Low stock</option>
            <option value="OUT_OF_STOCK">Out of stock</option>
          </Select>

          <Select
            value={filters.categoryId}
            onChange={(event) => setFilter('categoryId', event.target.value)}
            className="h-9 w-auto text-sm"
            aria-label="Filter by category"
          >
            <option value="all">All categories</option>
            {(categories.data ?? []).map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </Select>

          <Select
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value as StockQuery['status'])}
            className="h-9 w-auto text-sm"
            aria-label="Filter by product status"
          >
            <option value="active">Active products</option>
            <option value="inactive">Inactive products</option>
            <option value="all">All products</option>
          </Select>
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

      <StockMovementDialog open={movementOpen} onClose={() => setMovementOpen(false)} productId={movementProductId} />

      <StockHistoryDialog
        open={historyFor !== null}
        onClose={() => setHistoryFor(null)}
        productId={historyFor?.productId ?? null}
        productName={historyFor?.name ?? ''}
      />
    </>
  );
}

function SummaryTile({
  label,
  value,
  loading,
  tone,
}: {
  label: string;
  value: number | undefined;
  loading: boolean;
  tone?: 'success' | 'warning' | 'danger';
}) {
  return (
    <Card className="px-5 py-4">
      <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">{label}</p>
      <p
        className={cn(
          'tabular mt-1 text-2xl font-semibold',
          tone === 'success' && 'text-success',
          tone === 'warning' && 'text-warning',
          tone === 'danger' && 'text-destructive',
        )}
        aria-live="polite"
      >
        {loading ? <span className="text-base font-normal text-muted-foreground">—</span> : (value ?? 0)}
      </p>
    </Card>
  );
}
