import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ShoppingBag, Star } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { Dialog } from '@/components/ui/dialog';
import { Field, FormAlert, Input } from '@/components/ui/field';
import { ListToolbar } from '@/components/ui/list-toolbar';
import { ProductImage } from '@/components/ui/product-image';
import { SaveBar } from '@/components/ui/save-bar';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { PERMISSIONS } from '@/features/auth/permissions';
import { useSession } from '@/features/auth/session';
import { ONLINE_SHOP_FIELDS } from '@/features/business/business-form-values';
import { useBusinessSection } from '@/features/business/use-business-section';
import { fetchProducts, productsQueryKey } from '@/features/products/products.api';
import type { Product, ProductsQuery } from '@/features/products/products.api';
import { cn } from '@/lib/cn';
import { countOf, formatMoney } from '@/lib/format';
import { useListFilters } from '@/lib/use-list-filters';
import { setProductsOnline } from './online-shop.api';
import type { ProductsOnlineChange } from './online-shop.api';

/** Online shop: the smallest order customers may place, and which products they see. */
export function OnlineShopSection() {
  const { can } = useSession();
  return (
    <div className="grid gap-6">
      {can(PERMISSIONS.BUSINESS_MANAGE) && <SmallestOrder />}
      {can(PERMISSIONS.PRODUCTS_MANAGE) && <OnlineProducts />}
    </div>
  );
}

function SmallestOrder() {
  const { query, form, saveState, formError, submit, discard } = useBusinessSection(ONLINE_SHOP_FIELDS);

  if (query.isPending) return <LoadingState label="Loading business settings…" />;
  if (query.isError) return <ErrorState message={query.error.message} onRetry={() => void query.refetch()} />;

  return (
    <Card>
      <CardHeader icon={ShoppingBag} tint="emerald" title="Online orders" description="What customers can order from your online shop." />
      <form noValidate onSubmit={submit}>
        <CardBody className="grid gap-6">
          <Field
            layout="row"
            label="Smallest order"
            required
            description="Customers cannot place an order below this. Enter 0 for no limit."
            error={form.formState.errors.onlineMinimumOrder?.message}
          >
            {(controlProps) => <Input {...controlProps} inputMode="decimal" placeholder="0" {...form.register('onlineMinimumOrder')} />}
          </Field>
          {formError && <FormAlert>{formError}</FormAlert>}
        </CardBody>
        <SaveBar state={saveState} onDiscard={discard} />
      </form>
    </Card>
  );
}

const PAGE_SIZE = 20;
const SHOWN = [
  { value: 'all', label: 'All' },
  { value: 'true', label: 'In the shop' },
  { value: 'false', label: 'Not in the shop' },
];

/** What a customer would pay, for every unit that has a price. */
const pricesOf = ({ unit, sellingPrice, units }: Product) =>
  [{ name: unit, price: sellingPrice }, ...units.map((each) => ({ name: each.unitName, price: each.sellingPrice }))]
    .filter(({ price }) => Number(price) > 0)
    .map(({ name, price }) => `${name} ${formatMoney(price)}`)
    .join(', ');

function OnlineProducts() {
  const queryClient = useQueryClient();
  const { search, setSearch, debouncedSearch, filters, setFilter, page, setPage, isFiltered } = useListFilters({
    online: 'all' as 'all' | 'true' | 'false',
  });
  const [asking, setAsking] = useState<'show' | 'hide' | null>(null);

  const query: ProductsQuery = {
    search: debouncedSearch,
    status: 'active',
    categoryId: 'all',
    ...(filters.online === 'all' ? {} : { online: filters.online }),
    page,
    pageSize: PAGE_SIZE,
  };
  const products = useQuery({
    queryKey: productsQueryKey(query),
    queryFn: ({ signal }) => fetchProducts(query, signal),
    placeholderData: keepPreviousData,
  });

  // How many there are, whatever the list below is narrowed to.
  const everything: ProductsQuery = { search: '', status: 'active', categoryId: 'all', page: 1, pageSize: 1 };
  const counts = useQuery({
    queryKey: ['products', 'online-counts'],
    queryFn: async ({ signal }) => {
      const [all, online] = await Promise.all([fetchProducts(everything, signal), fetchProducts({ ...everything, online: 'true' }, signal)]);
      return { all: all.meta.total, online: online.meta.total };
    },
  });

  const change = useMutation({
    mutationFn: (sent: ProductsOnlineChange) => setProductsOnline(sent),
    onSuccess: () => setAsking(null),
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['products'] }),
  });
  const saving = (id: string) => change.isPending && Array.isArray(change.variables.productIds) && change.variables.productIds.includes(id);

  const columns: Column<Product>[] = [
    {
      key: 'name',
      header: 'Product',
      render: (row) => {
        const prices = pricesOf(row);
        return (
          <span className="flex items-center gap-3">
            <ProductImage src={row.imagePath} />
            <span className="min-w-0">
              <span className="block font-medium">{row.name}</span>
              {prices && <span className="block text-xs text-ink-muted">{prices}</span>}
              {(!prices || !row.imagePath) && (
                <span className="mt-1 flex flex-wrap gap-1.5">
                  {!prices && <Badge tone="warning">No selling price, so it will not appear</Badge>}
                  {!row.imagePath && <Badge tone="neutral">No picture</Badge>}
                </span>
              )}
            </span>
          </span>
        );
      },
    },
    {
      key: 'featured',
      header: 'Featured',
      align: 'center',
      render: (row) => (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label={`Featured: ${row.name}`}
          aria-pressed={row.featured}
          disabled={!row.showOnline || saving(row.id)}
          onClick={() => change.mutate({ productIds: [row.id], featured: !row.featured })}
        >
          <Star aria-hidden className={cn('h-4 w-4', row.featured && 'fill-current text-warning')} />
        </Button>
      ),
    },
    {
      key: 'online',
      header: 'Show in shop',
      align: 'center',
      render: (row) => (
        <Switch
          label={`Show in shop: ${row.name}`}
          checked={row.showOnline}
          busy={saving(row.id)}
          onChange={(showOnline) => change.mutate({ productIds: [row.id], showOnline })}
        />
      ),
    },
  ];

  const total = counts.data?.all ?? 0;
  const close = () => {
    change.reset();
    setAsking(null);
  };

  return (
    <Card>
      <CardHeader
        icon={ShoppingBag}
        tint="emerald"
        title="Products in the shop"
        description={
          counts.data
            ? `${counts.data.online} of ${countOf(total, 'product', 'products')} ${counts.data.online === 1 ? 'is' : 'are'} in the shop.`
            : 'Choose what customers can see and order.'
        }
        actions={
          <>
            <Button size="sm" variant="secondary" disabled={!total} onClick={() => setAsking('hide')}>
              Hide all
            </Button>
            <Button size="sm" disabled={!total} onClick={() => setAsking('show')}>
              Show all
            </Button>
          </>
        }
      />
      <ListToolbar search={search} onSearchChange={setSearch} searchLabel="Search products" placeholder="Search products…">
        <SegmentedControl label="Filter by shop" value={filters.online} options={SHOWN} onChange={(value) => setFilter('online', value as typeof filters.online)} />
      </ListToolbar>
      {change.isError && !asking && (
        <div className="px-5 pt-4">
          <FormAlert>{change.error.message}</FormAlert>
        </div>
      )}
      <DataTable
        columns={columns}
        rows={products.data?.data}
        rowKey={(row) => row.id}
        isPending={products.isPending}
        isError={products.isError}
        error={products.error}
        onRetry={() => void products.refetch()}
        loadingLabel="Loading products…"
        skeletonRows={6}
        scrollLabel="Products, scrollable"
        unit="products"
        meta={products.data?.meta}
        onPageChange={setPage}
        empty={{
          title: isFiltered ? 'No matching products' : 'No products yet',
          description: isFiltered ? 'Try a different search term or filter.' : 'Add products first, then choose which ones customers see.',
        }}
      />

      <Dialog
        open={asking !== null}
        onClose={close}
        size="sm"
        title={asking === 'hide' ? 'Hide every product?' : 'Show every product?'}
        footer={
          <div className="flex justify-end gap-2 max-sm:[&>*]:flex-1">
            <Button variant="secondary" onClick={close}>
              Cancel
            </Button>
            <Button
              variant={asking === 'hide' ? 'destructive' : 'primary'}
              loading={change.isPending}
              onClick={() => change.mutate({ productIds: 'all', showOnline: asking === 'show' })}
            >
              {asking === 'hide' ? 'Hide all products' : `Show all ${countOf(total, 'product', 'products')}`}
            </Button>
          </div>
        }
      >
        <p className="text-sm text-ink-muted">
          {asking === 'hide'
            ? 'Customers will not be able to order anything until you show a product again. Orders already placed are not affected.'
            : 'Customers will see every active product that has a selling price, with its price and whether it is in stock.'}
        </p>
        {change.isError && <FormAlert>{change.error.message}</FormAlert>}
      </Dialog>
    </Card>
  );
}
