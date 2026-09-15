import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Eye, Pencil, Plus } from 'lucide-react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardHeader } from '@/components/ui/card';
import { FilterSelect } from '@/components/ui/toolbar';
import { Button } from '@/components/ui/button';

import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { useListFilters } from '@/lib/use-list-filters';
import { formatMoney, formatQuantity } from '@/lib/format';
import { activeCategoriesQueryKey, fetchActiveCategories } from '@/features/categories/categories.api';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { fetchProducts, productsQueryKey } from './products.api';
import type { Product, ProductsQuery } from './products.api';

const PAGE_SIZE = 15;

export function ProductsPage() {
  const navigate = useNavigate();
  // Editing the catalogue is a narrower capability than reading it, so the row
  // action changes rather than disappearing: a user who may look but not change
  // still gets a way into the product.
  const { can } = useSession();
  const canManage = can(PERMISSIONS.PRODUCTS_MANAGE);
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    status: 'all' as ProductsQuery['status'],
    categoryId: 'all',
  });

  const query: ProductsQuery = {
    search: debouncedSearch,
    status: filters.status,
    categoryId: filters.categoryId,
    page,
    pageSize: PAGE_SIZE,
  };

  const products = useQuery({
    queryKey: productsQueryKey(query),
    queryFn: ({ signal }) => fetchProducts(query, signal),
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

  const columns: Column<Product>[] = [
    {
      key: 'name',
      header: 'Product',
      render: (row) => (
        <div className="flex items-center gap-3">
          {row.imagePath ? (
            <img src={row.imagePath} alt="" className="h-9 w-9 shrink-0 rounded border border-border object-contain" />
          ) : (
            <span
              aria-hidden
              className="grid grid-cols-1 h-9 w-9 shrink-0 place-items-center rounded border border-border bg-muted text-[10px] text-muted-foreground"
            >
              —
            </span>
          )}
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
    {
      key: 'purchasePrice',
      priority: 3,
      header: 'Purchase',
      align: 'right',
      className: 'tabular',
      render: (row) => formatMoney(row.purchasePrice, currency),
    },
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
      key: 'status', align: 'center',
      header: 'Status',
      render: (row) => <Badge tone={row.active ? 'success' : 'neutral'}>{row.active ? 'Active' : 'Inactive'}</Badge>,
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
            <Button size="sm" onClick={() => navigate('/products/new')}>
              <Plus aria-hidden className="h-4 w-4" />
              Add product
            </Button>
          )
        }
      />

      <Card>
        <CardHeader
          title="All products"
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

          <FilterSelect
            label="Filter by status"
            value={filters.status}
            onChange={(event) => setFilter('status', event.target.value as ProductsQuery['status'])}
          >
            <option value="all">All statuses</option>
            <option value="active">Active only</option>
            <option value="inactive">Inactive only</option>
          </FilterSelect>
        </ListToolbar>

        <DataTable
          columns={columns}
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
            title: isFiltered ? 'No matching products' : 'No products yet',
            description: isFiltered
              ? 'Try a different search term or filter.'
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
