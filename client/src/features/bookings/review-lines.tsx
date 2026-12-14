import { Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { Combobox } from '@/components/ui/combobox';
import { Field, Input, Select } from '@/components/ui/field';
import { ProductImage } from '@/components/ui/product-image';
import { formatMoney } from '@/lib/format';
import type { DisplayTotals } from '@/features/invoices/invoice-totals';
import type { LineDiscountType } from '@/features/invoices/invoices.api';
import { sellingUnitOf, sellingUnitsOf } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';
import type { BookingLine } from './bookings.api';
import { changedPrice } from './review-form';
import type { ReviewLine } from './review-form';

/** The products on an order, each one the office may change. */
export function ReviewLines({
  lines,
  totals,
  bookingLines,
  products,
  currency,
  onChange,
}: {
  lines: ReviewLine[];
  totals: DisplayTotals;
  /** As booked, for what is true of a product no longer in the active list. */
  bookingLines: BookingLine[];
  products: ReadonlyMap<string, ProductOption>;
  currency: string;
  onChange: (lines: ReviewLine[]) => void;
}) {
  const edit = (index: number, patch: Partial<ReviewLine>) =>
    onChange(lines.map((line, at) => (at === index ? { ...line, ...patch } : line)));

  const add = (productId: string) => {
    const product = products.get(productId);
    if (!product) return;
    const taken = new Set(lines.filter((line) => line.productId === productId).map((line) => line.unitId));
    const unit = sellingUnitsOf(product).find((candidate) => !taken.has(candidate.unitId));
    if (!unit) return;
    onChange([
      ...lines,
      {
        productId,
        productName: product.name,
        unitId: unit.unitId,
        unitName: unit.unitName,
        conversion: unit.conversion,
        quantity: '1',
        unitPrice: unit.sellingPrice,
        discountType: 'AMOUNT',
        discountValue: '',
        imagePath: product.imagePath,
      },
    ]);
  };

  return (
    <Card className="grid grid-cols-1 gap-3 p-4">
      <h2 className="text-h3">Products</h2>
      <ul className="grid grid-cols-1 divide-y divide-line">
        {lines.map((line, index) => {
          const product = products.get(line.productId);
          const booked = bookingLines.find((item) => item.productId === line.productId);
          const units = product ? sellingUnitsOf(product) : [];
          const listed = changedPrice(line, products);
          return (
            <li key={`${line.productId}:${index}`} aria-label={line.productName} className="grid grid-cols-1 gap-2 py-3">
              <div className="flex items-center gap-3">
                <ProductImage src={line.imagePath} size="md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{line.productName}</span>
                  {booked && !booked.productActive && <Badge tone="warning">Inactive product</Badge>}
                  {booked && booked.productActive && !booked.unitActive && <Badge tone="warning">Unit no longer sold</Badge>}
                </span>
                <span className="tabular font-semibold">{formatMoney(totals.lines[index]?.total, currency)}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${line.productName}`}
                  onClick={() => onChange(lines.filter((_, at) => at !== index))}
                >
                  <Trash2 aria-hidden className="h-4 w-4" />
                </Button>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <Field label="Unit">
                  {(control) =>
                    product ? (
                      <Select
                        {...control}
                        value={line.unitId}
                        onChange={(event) => {
                          // A different unit is a different price.
                          const unit = sellingUnitOf(product, event.target.value);
                          edit(index, {
                            unitId: unit.unitId,
                            unitName: unit.unitName,
                            conversion: unit.conversion,
                            unitPrice: unit.sellingPrice,
                          });
                        }}
                      >
                        {!units.some((unit) => unit.unitId === line.unitId) && (
                          <option value={line.unitId}>{line.unitName}</option>
                        )}
                        {units.map((unit) => (
                          <option key={unit.unitId} value={unit.unitId}>
                            {unit.unitName}
                          </option>
                        ))}
                      </Select>
                    ) : (
                      <Input {...control} value={line.unitName} readOnly />
                    )
                  }
                </Field>
                <Field label="Quantity">
                  {(control) => (
                    <Input
                      {...control}
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(event) => edit(index, { quantity: event.target.value })}
                    />
                  )}
                </Field>
                <Field label="Price">
                  {(control) => (
                    <Input
                      {...control}
                      inputMode="decimal"
                      value={line.unitPrice}
                      onChange={(event) => edit(index, { unitPrice: event.target.value })}
                    />
                  )}
                </Field>
                <Field label="Discount">
                  {(control) => (
                    <Input
                      {...control}
                      inputMode="decimal"
                      placeholder="0"
                      value={line.discountValue === '0' ? '' : line.discountValue}
                      onChange={(event) => edit(index, { discountValue: event.target.value })}
                    />
                  )}
                </Field>
                <Field label="Discount type">
                  {(control) => (
                    <Select
                      {...control}
                      value={line.discountType}
                      onChange={(event) => edit(index, { discountType: event.target.value as LineDiscountType })}
                    >
                      <option value="AMOUNT">Amount</option>
                      <option value="PERCENT">Percent</option>
                    </Select>
                  )}
                </Field>
              </div>
              {listed !== null && (
                <p className="text-body-sm text-warning">
                  List price today is {formatMoney(listed, currency)}.{' '}
                  <button type="button" className="font-semibold underline" onClick={() => edit(index, { unitPrice: listed })}>
                    Use today's price
                  </button>
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <Field label="Add a product">
        {(control) => (
          <Combobox
            {...control}
            value=""
            placeholder="Search products"
            options={[...products.values()].map((product) => ({
              value: product.id,
              label: product.name,
              description: product.sku,
            }))}
            onChange={add}
          />
        )}
      </Field>
    </Card>
  );
}
