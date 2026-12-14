import { useState } from 'react';
import { Minus, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/field';
import { ProductImage } from '@/components/ui/product-image';
import { cn } from '@/lib/cn';
import { formatMoney, formatQuantity } from '@/lib/format';
import { computeTotals } from '@/features/invoices/invoice-totals';
import type { LineDiscountType } from '@/features/invoices/invoices.api';
import { availableIn, sellingUnitOf, sellingUnitsOf } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';
import type { CartLine } from './cart';

/**
 * Choosing how to sell one product: the unit, how many, and any discount.
 *
 * The price is shown and cannot be typed over: a booker gives a discount, not a
 * price of their own.
 */
export function UnitSheet({
  product,
  currency,
  onAdd,
  onClose,
}: {
  product: ProductOption;
  currency: string;
  onAdd: (line: CartLine) => void;
  onClose: () => void;
}) {
  const units = sellingUnitsOf(product);
  const [unitId, setUnitId] = useState(product.baseUnitId);
  const [quantity, setQuantity] = useState('1');
  const [discountType, setDiscountType] = useState<LineDiscountType>('AMOUNT');
  const [discountValue, setDiscountValue] = useState('');

  const unit = sellingUnitOf(product, unitId);
  const available = availableIn(product, unit);
  const amount = Number(quantity);
  const preview = computeTotals(
    [{ quantity, unitPrice: unit.sellingPrice, discountType, discountValue }],
    '',
    '0',
  );
  const discountTooBig =
    discountType === 'PERCENT'
      ? Number(discountValue || 0) > 100
      : Number(discountValue || 0) > Number(preview.subtotal);
  const valid = /^\d{1,11}(\.\d{1,3})?$/.test(quantity) && amount > 0 && /^(\d+(\.\d{1,2})?)?$/.test(discountValue) && !discountTooBig;

  const step = (delta: number) => setQuantity(String(Math.max(Math.round((amount || 0) + delta), 1)));

  const add = () => {
    if (!valid) return;
    onAdd({
      productId: product.id,
      productName: product.name,
      unitId: unit.unitId,
      unitName: unit.unitName,
      conversion: unit.conversion,
      quantity,
      unitPrice: unit.sellingPrice,
      discountType,
      discountValue: discountValue === '' ? '0' : discountValue,
      imagePath: product.imagePath,
    });
  };

  return (
    <Dialog
      open
      onClose={onClose}
      size="sm"
      title={product.name}
      footer={
        <div className="flex items-center justify-between gap-3">
          <span className="tabular text-body font-semibold">{formatMoney(preview.total, currency)}</span>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={add} disabled={!valid}>
              Add to order
            </Button>
          </div>
        </div>
      }
    >
      <form
        className="grid grid-cols-1 gap-4 px-5 py-4"
        onSubmit={(event) => {
          event.preventDefault();
          add();
        }}
      >
        <ProductImage src={product.imagePath} alt={product.name} className="h-40 w-full" />

        <fieldset className="grid grid-cols-1 gap-2">
          <legend className="mb-1 text-body-sm font-semibold">Unit</legend>
          <div className="grid grid-cols-2 gap-2">
            {units.map((option) => (
              <button
                key={option.unitId}
                type="button"
                aria-pressed={option.unitId === unit.unitId}
                onClick={() => setUnitId(option.unitId)}
                className={cn(
                  'grid grid-cols-1 rounded-lg border px-3 py-2 text-left transition',
                  option.unitId === unit.unitId ? 'border-brand bg-surface ring-1 ring-brand' : 'border-line bg-surface-sunken',
                )}
              >
                <span className="text-body-sm font-semibold">
                  {option.unitName}
                  {!option.isBase && ` (${formatQuantity(option.conversion)} ${product.unit})`}
                </span>
                <span className="tabular text-body-sm">{formatMoney(option.sellingPrice, currency)}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="grid grid-cols-1 gap-1">
          <span className="text-body-sm font-semibold">Quantity</span>
          <div className="flex items-center gap-2">
            <Button type="button" variant="secondary" onClick={() => step(-1)} aria-label="One less">
              <Minus aria-hidden className="h-4 w-4" />
            </Button>
            <Input
              aria-label="Quantity"
              inputMode="decimal"
              className="text-center"
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
              onFocus={(event) => event.target.select()}
            />
            <Button type="button" variant="secondary" onClick={() => step(1)} aria-label="One more">
              <Plus aria-hidden className="h-4 w-4" />
            </Button>
          </div>
          <span className={cn('text-caption', amount > available.quantity ? 'text-warning' : 'text-ink-muted')}>
            {amount > available.quantity
              ? `Only ${available.label}. You can still book it; the office will check.`
              : available.label}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-1">
          <span className="text-body-sm font-semibold">Discount on this product</span>
          <div className="flex gap-2">
            <Select
              aria-label="Discount type"
              className="w-32"
              value={discountType}
              onChange={(event) => setDiscountType(event.target.value as LineDiscountType)}
            >
              <option value="AMOUNT">Amount</option>
              <option value="PERCENT">Percent</option>
            </Select>
            <Input
              aria-label="Discount"
              inputMode="decimal"
              placeholder="0"
              value={discountValue}
              onChange={(event) => setDiscountValue(event.target.value)}
            />
          </div>
          {discountTooBig && <span className="text-caption text-danger">The discount is larger than the line.</span>}
        </div>
        {/* Lets Enter add the product from the keyboard. */}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden>
          Add
        </button>
      </form>
    </Dialog>
  );
}
