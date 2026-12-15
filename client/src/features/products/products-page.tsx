import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, FileUp, Package, PackageX, Pencil, Plus, Tag, TriangleAlert, Warehouse } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Switch } from '@/components/ui/switch';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { KpiBand, KpiCard } from '@/components/ui/kpi-card';
import { MoneyText } from '@/components/ui/money-text';
import { useListFilters } from '@/lib/use-list-filters';
import { formatMoney, formatQuantity } from '@/lib/format';
import { cn } from '@/lib/cn';
import { activeCategoriesQueryKey, fetchActiveCategories } from '@/features/categories/categories.api';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { useSession } from '@/features/auth/session';
import { ProductImage } from '@/components/ui/product-image';
import { PERMISSIONS } from '@/features/auth/permissions';
import { ProductImportDialog } from './import/product-import-dialog';
import { fetchProductStats, fetchProducts, productStatsQueryKey, productsQueryKey, updateProduct } from './products.api';
import type { Product, ProductScope, ProductsQuery } from './products.api';

const PAGE_SIZE = 15;

export function ProductsPage() {
  const navigate = useNavigate();
  // Editing the catalogue is a narrower capability than reading it, so the row
  // action changes rather than disappearing: a user who may look but not change
  // still gets a way into the product.
  const { can } = useSession();
  const canManage = can(PERMISSIONS.PRODUCTS_MANAGE);
  const seesCosts = can(PERMISSIONS.COSTS_VIEW);
  // An order booker sells what is on the shelf: retired and sold-out products are
  // no use to them. Whoever manages the catalogue sees the lot, to restock it.
  const forSelling = can(PERMISSIONS.ORDERS_BOOK) && !canManage;
  const [importOpen, setImportOpen] = useState(false);
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as ProductsQuery['status'],
    categoryId: 'all',
  });

  // The band takes every filter the list has: whether a product is active is who
  // is in the list, so "120 products" has to mean the 120 rows.
  const scope: ProductScope = {
    search: debouncedSearch,
    status: forSelling ? 'active' : filters.status,
    categoryId: filters.categoryId,
    ...(forSelling ? { inStock: 'true' as const } : {}),
  };

  const query: ProductsQuery = {
    ...scope,
    page,
    pageSize: PAGE_SIZE,
  };

  const products = useQuery({
    queryKey: productsQueryKey(query),
    queryFn: ({ signal }) => fetchProducts(query, signal),
    placeholderData: keepPreviousData,
  });

  const stats = useQuery({
    queryKey: productStatsQueryKey(scope),
    queryFn: ({ signal }) => fetchProductStats(scope, signal),
    // Keep the last answer up while a new filter's is on its way, so the band
    // dims rather than collapsing to bars on every keystroke in the search box.
    placeholderData: keepPreviousData,
  });

  const categories = useQuery({
    queryKey: activeCategoriesQueryKey,
    queryFn: ({ signal }) => fetchActiveCategories(signal),
    staleTime: 5 * 60_000,
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  const categoryLabel =
    filters.categoryId === 'all' ? null : (categories.data?.find((c) => c.id === filters.categoryId)?.name ?? null);
  const scopeLabels = [
    forSelling
      ? 'In stock'
      : filters.status === 'all'
        ? 'All products'
        : filters.status === 'active'
          ? 'Active only'
          : 'Inactive only',
    categoryLabel,
    debouncedSearch ? `“${debouncedSearch}”` : null,
  ].filter((part): part is string => part !== null);
  const totals = stats.data;

  const queryClient = useQueryClient();
  // Which row is saving, so only that switch goes busy rather than the column.
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ name: string; active: boolean } | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);

  /**
   * Retire a product, or bring it back.
   *
   * Not optimistic. The row is refetched after the server confirms, because
   * under the `Active products` filter a deactivated product leaves the list
   * entirely — a row that vanished before the save succeeded and then came back
   * on failure would be worse than a moment's wait. The message below says what
   * happened, so a row disappearing is explained rather than startling.
   */
  const toggleActive = useMutation({
    mutationFn: ({ id, active }: { id: string; name: string; active: boolean }) => updateProduct(id, { active }),
    onMutate: ({ id }) => {
      setPendingId(id);
      setStatusError(null);
      setNotice(null);
    },
    onSuccess: async (_product, { name, active }) => {
      setNotice({ name, active });
      // The whole `products` root: the list, the product's own detail page, and
      // the options the sale screen picks from — an inactive product must stop
      // appearing there too.
      await queryClient.invalidateQueries({ queryKey: ['products'] });
    },
    onError: (error: Error) => setStatusError(error.message),
    onSettled: () => setPendingId(null),
  });

  const columns: Column<Product>[] = [
    {
      key: 'name',
      header: 'Product',
      render: (row) => (
        <div className="flex items-center gap-3">
          <ProductImage src={row.imagePath} size="sm" className="h-9 w-9" />
          <span className="min-w-0">
            <Link to={`/products/${row.id}`} className="block truncate font-medium underline-offset-2 hover:underline">
              {row.name}
            </Link>
            <span className="block font-mono text-xs text-muted-foreground">{row.sku}</span>
          </span>
        </div>
      ),
    },
    {
      key: 'category',
      priority: 2,
      header: 'Category',
      render: (row) => row.category.name,
    },
    ...(seesCosts
      ? [
          {
            key: 'purchasePrice',
            priority: 3 as const,
            header: 'Purchase',
            align: 'right' as const,
            className: 'tabular',
            render: (row: Product) => formatMoney(row.purchasePrice ?? '0', currency),
          },
        ]
      : []),
    {
      key: 'sellingPrice',
      header: 'Selling',
      align: 'right',
      className: 'tabular',
      render: (row) => formatMoney(row.sellingPrice, currency),
    },
    {
      key: 'currentStock',
      priority: 2,
      header: 'Stock',
      align: 'right',
      className: 'tabular',
      // Displayed from the server's cached figure. It is not editable here:
      // stock changes only through a recorded movement.
      render: (row) => (
        <span>
          {formatQuantity(row.currentStock)} <span className="text-xs text-muted-foreground">{row.unit}</span>
        </span>
      ),
    },
    {
      key: 'status',
      align: 'center',
      header: 'Status',
      /*
       * Switched here rather than only inside the edit form. Retiring a line and
       * bringing it back is the one catalogue change a shop makes often — a
       * season ends, a supplier stops stocking something — and walking through a
       * whole product form to flip one boolean is the long way round.
       *
       * A reader who cannot change the catalogue still sees the state, as a
       * badge. Showing them a disabled switch would only raise the question of
       * why it is disabled.
       */
      render: (row) =>
        canManage ? (
          <span className="inline-flex items-center gap-2">
            <Switch
              checked={row.active}
              busy={pendingId === row.id}
              label={`${row.name} is ${row.active ? 'active' : 'inactive'}`}
              onChange={(next) => toggleActive.mutate({ id: row.id, name: row.name, active: next })}
            />
            {/* The word, not just the colour and the knob position. */}
            <span className={cn('text-xs', row.active ? 'text-ink' : 'text-ink-muted')}>
              {row.active ? 'Active' : 'Inactive'}
            </span>
          </span>
        ) : (
          <Badge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</Badge>
        ),
    },
    {
      key: 'actions',
      header: 'Actions',
      srOnlyHeader: true,
      align: 'right',
      render: (row) =>
        canManage ? (
          <Button size="sm" variant="ghost" onClick={() => navigate(`/products/${row.id}/edit`)}>
            <Pencil aria-hidden className="h-3.5 w-3.5" />
            Edit
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => navigate(`/products/${row.id}`)}>
            <Eye aria-hidden className="h-3.5 w-3.5" />
            View
          </Button>
        ),
    },
  ];

  return (
    <>
      <PageHeading
        title="Products"
        description="Catalogue, pricing, units and low-stock thresholds."
        actions={
          canManage && (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
                <FileUp aria-hidden className="h-4 w-4" />
                Import
              </Button>
              <Button size="sm" onClick={() => navigate('/products/new')}>
                <Plus aria-hidden className="h-4 w-4" />
                Add product
              </Button>
            </div>
          )
        }
      />

      {importOpen && <ProductImportDialog open onClose={() => setImportOpen(false)} />}

      {/* Said out here rather than in the row, because under the `Active
          products` filter the row it refers to has just left the table. */}
      {notice && (
        <Callout tone="success" role="status" className="mb-4">
          {notice.name} is now {notice.active ? 'active' : 'inactive'}.
          {!notice.active && ' It stays on past invoices but can no longer be sold or restocked.'}
        </Callout>
      )}

      {statusError && (
        <Callout tone="danger" role="alert" className="mb-4">
          {statusError}
        </Callout>
      )}

      <KpiBand
        label="Product totals"
        scope={scopeLabels}
        isPending={stats.isPending}
        isRefreshing={stats.isPlaceholderData}
        isError={stats.isError}
        onRetry={() => void stats.refetch()}
      >
        <KpiCard
          icon={Package}
          tint="indigo"
          label="Products"
          value={totals?.products}
          detail={
            totals ? (forSelling ? 'In stock now' : `${totals.active} active, ${totals.inactive} inactive`) : undefined
          }
        />
        {seesCosts && (
          <KpiCard
            icon={Warehouse}
            tint="indigo"
            label="Stock value"
            value={totals ? <MoneyText value={totals.stockValue ?? '0'} currency={currency} /> : undefined}
            detail={totals ? 'On hand, at purchase price' : undefined}
          />
        )}
        <KpiCard
          icon={TriangleAlert}
          tint="amber"
          label="Low stock"
          value={totals?.lowStock}
          detail={totals ? 'At or below the reorder level' : undefined}
          tone={totals && totals.lowStock > 0 ? 'warning' : 'default'}
        />
        {!forSelling && (
          <KpiCard
            icon={PackageX}
            tint="rose"
            label="Out of stock"
            value={totals?.outOfStock}
            detail={totals ? 'Nothing left on the shelf' : undefined}
            tone={totals && totals.outOfStock > 0 ? 'danger' : 'default'}
          />
        )}
        <KpiCard
          icon={Tag}
          tint="indigo"
          label="Retail value"
          value={totals ? <MoneyText value={totals.retailValue} currency={currency} /> : undefined}
          detail={totals ? 'If all of it sold at the selling price' : undefined}
        />
      </KpiBand>

      <Card>
        <CardHeader
          title={forSelling ? 'Products in stock' : 'All products'}
          description="Stock quantities are shown here but are changed from the Stock screen, so every movement is recorded."
        />

        <ListToolbar
          search={search}
          onSearchChange={setSearch}
          searchLabel="Search products"
          placeholder="Search by name, SKU or barcode…"
        >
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

          {!forSelling && (
            <FilterSelect
              label="Filter by status"
              value={filters.status}
              onChange={(event) => setFilter('status', event.target.value as ProductsQuery['status'])}
            >
              <option value="all">All statuses</option>
              <option value="active">Active only</option>
              <option value="inactive">Inactive only</option>
            </FilterSelect>
          )}
        </ListToolbar>

        <DataTable
          columns={forSelling ? columns.filter((column) => column.key !== 'status') : columns}
          rows={products.data?.data}
          rowKey={(row) => row.id}
          isPending={products.isPending}
          isError={products.isError}
          error={products.error}
          onRetry={() => void products.refetch()}
          loadingLabel="Loading products…"
          skeletonRows={8}
          stickyHeader
          scrollLabel="Products, scrollable"
          unit="products"
          meta={products.data?.meta}
          onPageChange={setPage}
          empty={{
            title: isFiltered ? 'No matching products' : forSelling ? 'Nothing in stock' : 'No products yet',
            description: isFiltered
              ? 'Try a different search term or filter.'
              : forSelling
                ? 'Products appear here when there is stock to sell.'
                : 'Add your first product to start building the catalogue.',
            action:
              isFiltered || !canManage ? undefined : (
                <Button size="sm" onClick={() => navigate('/products/new')}>
                  <Plus aria-hidden className="h-4 w-4" />
                  Add product
                </Button>
              ),
          }}
        />
      </Card>
    </>
  );
}
