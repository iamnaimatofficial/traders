import { useNavigate, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, Pencil } from 'lucide-react';
import type { ReactNode } from 'react';
import { PageHeading } from '@/components/app-shell';
import { Badge, Card, CardBody, CardHeader } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/ui/data-table';
import type { Column } from '@/components/ui/data-table';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import { useSession } from '@/features/auth/session';
import { PERMISSIONS } from '@/features/auth/permissions';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { ImageWithFallback } from '@/components/ui/product-image';
import { fetchProduct, productQueryKey } from './products.api';
import type { ProductUnit } from './products.api';

/**
 * One product, read-only.
 *
 * Exists because opening the catalogue's edit form is the wrong way to answer
 * "what does this cost and how many are left" — the question asked far more
 * often than "change this". A read-only page also means anyone who may read the
 * catalogue can be sent a link to a product, including roles that hold
 * `invoices.create` or `stock.view` but not `products.manage` and so cannot edit
 * at all.
 *
 * Stock is shown but never editable here. It is a projection of recorded
 * movements owned by the stock module, so it changes only through an entry that
 * leaves a movement behind it.
 */
export function ProductDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const { can } = useSession();
  const canManage = can(PERMISSIONS.PRODUCTS_MANAGE);

  const product = useQuery({
    queryKey: productQueryKey(id),
    queryFn: ({ signal }) => fetchProduct(id, signal),
    enabled: id !== '',
  });

  const business = useQuery({
    queryKey: businessQueryKey,
    queryFn: ({ signal }) => fetchBusiness(signal),
    staleTime: 5 * 60_000,
  });
  const currency = business.data?.currency ?? 'PKR';

  if (product.isPending) return <LoadingState label="Loading product…" />;
  if (product.isError) {
    return <ErrorState message={product.error.message} onRetry={() => void product.refetch()} />;
  }

  const data = product.data;
  const stock = Number(data.currentStock);
  const minimum = Number(data.minimumStock);
  const stockTone = stock <= 0 ? 'danger' : stock <= minimum ? 'warning' : 'success';
  const stockLabel = stock <= 0 ? 'Out of stock' : stock <= minimum ? 'Low stock' : 'In stock';

  return (
    <>
      <PageHeading
        title={data.name}
        description={`${data.sku} · ${data.category.name}`}
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => navigate('/products')}>
              <ArrowLeft aria-hidden className="h-4 w-4" />
              All products
            </Button>
            {canManage && (
              <Button size="sm" onClick={() => navigate(`/products/${data.id}/edit`)}>
                <Pencil aria-hidden className="h-4 w-4" />
                Edit product
              </Button>
            )}
          </div>
        }
      />

      {!data.active && (
        <div className="mb-6">
          <Card className="border-warning-line bg-warning-surface">
            <CardBody className="text-sm text-warning">
              This product is inactive. It stays in history and on past invoices, but it cannot be added to a new sale.
            </CardBody>
          </Card>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
        <div className="grid grid-cols-1 gap-6">
          <Card>
            <CardHeader
              title="Product"
              actions={<Badge tone={data.active ? 'success' : 'neutral'}>{data.active ? 'Active' : 'Inactive'}</Badge>}
            />
            <CardBody>
              {/* First, and large: the picture is how a product is recognised. Contained,
                  not cropped, so the whole label is visible; it opens full size on click. */}
              {data.imagePath ? (
                <a
                  href={data.imagePath}
                  target="_blank"
                  rel="noreferrer"
                  aria-label={`Open the full-size picture of ${data.name}`}
                  className="relative mb-5 block h-64 overflow-hidden rounded-md border border-border bg-surface-sunken sm:h-80"
                >
                  <ImageWithFallback
                    src={data.imagePath}
                    alt={data.name}
                    className="absolute inset-0 h-full w-full object-contain p-2"
                    fallback={<span className="absolute inset-0 grid place-items-center text-sm text-muted-foreground">No image</span>}
                  />
                </a>
              ) : (
                <div className="mb-5 grid h-40 place-items-center rounded-md border border-dashed border-border bg-surface-sunken text-sm text-muted-foreground">
                  No image
                </div>
              )}

              <dl className="grid grid-cols-1 gap-2 text-sm">
                <Row label="SKU" value={<span className="font-mono">{data.sku}</span>} />
                <Row
                  label="Barcode"
                  value={data.barcode ? <span className="font-mono">{data.barcode}</span> : <Muted>Not set</Muted>}
                />
                <Row label="Category" value={data.category.name} />
                <Row label="Base unit" value={data.unit} />
              </dl>

              {data.description && (
                <p className="mt-5 border-t border-border pt-4 text-sm text-muted-foreground">{data.description}</p>
              )}
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title="Selling units"
              description={`Other ways this product is sold. Stock stays one figure in ${data.unit}; selling one of these deducts its conversion.`}
            />
            <DataTable
              columns={unitColumns(currency, data.unit)}
              rows={data.units}
              rowKey={(unit) => unit.id}
              scrollLabel="Selling units, scrollable"
              empty={{
                title: `Sold only in ${data.unit}`,
                description: 'No additional selling units are configured for this product.',
              }}
            />
          </Card>
        </div>

        <div className="grid grid-cols-1 gap-6">
          <Card>
            <CardHeader title="Stock" description="Changed only from the Stock screen." />
            <CardBody>
              <div className="flex items-baseline gap-2">
                <span className="text-h2 tabular">{formatQuantity(data.currentStock)}</span>
                <span className="text-sm text-muted-foreground">{data.unit}</span>
              </div>
              <div className="mt-2">
                <Badge tone={stockTone}>{stockLabel}</Badge>
              </div>
              <dl className="mt-4 grid grid-cols-1 gap-2 border-t border-border pt-3 text-sm">
                <Row
                  label="Minimum stock"
                  value={
                    <span className="tabular">
                      {formatQuantity(data.minimumStock)} {data.unit}
                    </span>
                  }
                />
                {data.purchasePrice !== undefined && (
                  <Row
                    label="Stock value at cost"
                    value={
                      <span className="tabular">
                        {formatMoney(String(Number(data.currentStock) * Number(data.purchasePrice)), currency)}
                      </span>
                    }
                  />
                )}
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Pricing" description={`Per one ${data.unit}.`} />
            <CardBody>
              <dl className="grid grid-cols-1 gap-2 text-sm">
                {data.purchasePrice !== undefined && (
                  <Row label="Purchase" value={<span className="tabular">{formatMoney(data.purchasePrice, currency)}</span>} />
                )}
                <Row label="Selling" value={<span className="tabular">{formatMoney(data.sellingPrice, currency)}</span>} />
                <Row
                  label="Wholesale"
                  value={
                    data.wholesalePrice ? (
                      <span className="tabular">{formatMoney(data.wholesalePrice, currency)}</span>
                    ) : (
                      <Muted>Not set</Muted>
                    )
                  }
                />
                {data.purchasePrice !== undefined && (
                  <Margin purchase={data.purchasePrice} selling={data.sellingPrice} currency={currency} />
                )}
              </dl>
            </CardBody>
          </Card>

          <Card>
            <CardHeader title="Record" />
            <CardBody>
              <dl className="grid grid-cols-1 gap-2 text-sm">
                <Row label="Added" value={formatDateTime(data.createdAt)} />
                <Row label="Last updated" value={formatDateTime(data.updatedAt)} />
              </dl>
            </CardBody>
          </Card>
        </div>
      </div>
    </>
  );
}

/**
 * Margin on the base unit.
 *
 * Shown as money and percentage together: the percentage is what a shop
 * compares between products, and the money is what it actually earns. A
 * purchase price of zero has no meaningful percentage, so that case prints the
 * amount alone rather than a division by zero.
 */
function Margin({ purchase, selling, currency }: { purchase: string; selling: string; currency: string }) {
  const cost = Number(purchase);
  const price = Number(selling);
  const profit = price - cost;
  const percent = cost > 0 ? (profit / cost) * 100 : null;

  return (
    <div className="flex justify-between gap-4 border-t border-border pt-2 font-medium">
      <dt>Margin</dt>
      <dd className={profit < 0 ? 'tabular text-destructive' : 'tabular text-success'}>
        {formatMoney(String(profit), currency)}
        {percent !== null && <span className="ml-1 text-xs font-normal">({percent.toFixed(1)}%)</span>}
      </dd>
    </div>
  );
}

function unitColumns(currency: string, baseUnit: string): Column<ProductUnit>[] {
  return [
    { key: 'unitName', header: 'Unit', render: (unit) => <span className="font-medium">{unit.unitName}</span> },
    {
      key: 'conversion',
      header: `${baseUnit} per unit`,
      align: 'right',
      className: 'tabular',
      render: (unit) => formatQuantity(unit.conversion),
    },
    {
      key: 'sellingPrice',
      header: 'Selling',
      align: 'right',
      className: 'tabular',
      render: (unit) => formatMoney(unit.sellingPrice, currency),
    },
    {
      key: 'wholesalePrice',
      priority: 2,
      header: 'Wholesale',
      align: 'right',
      className: 'tabular',
      render: (unit) => (unit.wholesalePrice ? formatMoney(unit.wholesalePrice, currency) : <Muted>—</Muted>),
    },
    {
      key: 'barcode',
      priority: 3,
      header: 'Barcode',
      render: (unit) => (unit.barcode ? <span className="font-mono text-xs">{unit.barcode}</span> : <Muted>—</Muted>),
    },
  ];
}

function Row({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div className="flex justify-between gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right">{value}</dd>
    </div>
  );
}

function Muted({ children }: { children: ReactNode }) {
  return <span className="text-muted-foreground">{children}</span>;
}
