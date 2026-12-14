import { Minus, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Field, Input, Textarea } from '@/components/ui/field';
import { SummaryRow } from '@/components/ui/layout';
import { ProductImage } from '@/components/ui/product-image';
import { EmptyState } from '@/components/ui/states';
import { formatMoney } from '@/lib/format';
import { cartTotals, sameLine } from './cart';
import type { CartLine, OrderDraft } from './cart';

/** The lines of the order being taken, and what they come to. */
export function OrderCart({
  draft,
  currency,
  onChange,
}: {
  draft: OrderDraft;
  currency: string;
  onChange: (patch: Partial<OrderDraft>) => void;
}) {
  const totals = cartTotals(draft);

  const setQuantity = (line: CartLine, quantity: string) =>
    onChange({ lines: draft.lines.map((entry) => (sameLine(entry, line) ? { ...entry, quantity } : entry)) });
  const remove = (line: CartLine) => onChange({ lines: draft.lines.filter((entry) => !sameLine(entry, line)) });

  if (draft.lines.length === 0) {
    return <EmptyState compact description="Tap a product to add it to the order." />;
  }

  return (
    <div className="grid grid-cols-1 gap-4">
      <ul className="divide-y divide-line">
        {draft.lines.map((line, index) => {
          const name = `${line.productName}, ${line.unitName}`;
          const amount = Number(line.quantity) || 0;
          return (
            <li key={`${line.productId}:${line.unitId}`} className="flex gap-3 py-3">
              <ProductImage src={line.imagePath} size="md" />
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-1">
                <span className="text-body-sm font-semibold text-ink">{line.productName}</span>
                <span className="tabular text-caption text-ink-muted">
                  {formatMoney(line.unitPrice, currency)} / {line.unitName}
                  {Number(line.discountValue) > 0 &&
                    ` · discount ${line.discountType === 'PERCENT' ? `${line.discountValue}%` : formatMoney(line.discountValue, currency)}`}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`One less ${name}`}
                    disabled={amount <= 1}
                    onClick={() => setQuantity(line, String(Math.round((amount - 1) * 1000) / 1000))}
                  >
                    <Minus aria-hidden className="h-3.5 w-3.5" />
                  </Button>
                  <Input
                    aria-label={`Quantity of ${name}`}
                    inputMode="decimal"
                    className="h-9 w-16 px-1 text-center"
                    value={line.quantity}
                    onChange={(event) => setQuantity(line, event.target.value)}
                    onFocus={(event) => event.target.select()}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`One more ${name}`}
                    onClick={() => setQuantity(line, String(Math.round((amount + 1) * 1000) / 1000))}
                  >
                    <Plus aria-hidden className="h-3.5 w-3.5" />
                  </Button>
                  <span className="tabular ml-auto whitespace-nowrap text-body-sm font-semibold">
                    {formatMoney(totals.lines[index]?.total ?? '0', currency)}
                  </span>
                  <Button size="sm" variant="ghost" aria-label={`Remove ${name}`} onClick={() => remove(line)}>
                    <Trash2 aria-hidden className="h-3.5 w-3.5" />
                  </Button>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <Field label="Discount on the whole order">
        {(control) => (
          <Input
            {...control}
            inputMode="decimal"
            placeholder="0"
            value={draft.discount}
            onChange={(event) => onChange({ discount: event.target.value.replace(/[^\d.]/g, '') })}
          />
        )}
      </Field>
      <Field label="Note for the office">
        {(control) => (
          <Textarea {...control} rows={2} value={draft.notes} onChange={(event) => onChange({ notes: event.target.value })} />
        )}
      </Field>

      <div className="grid grid-cols-1 gap-1 border-t border-line pt-3">
        <SummaryRow label="Subtotal" value={formatMoney(totals.subtotal, currency)} />
        {Number(totals.itemDiscount) + Number(totals.discount) > 0 && (
          <SummaryRow
            label="Discount"
            value={`- ${formatMoney(Number(totals.itemDiscount) + Number(totals.discount), currency)}`}
          />
        )}
        <SummaryRow strong label="Total" value={formatMoney(totals.total, currency)} />
      </div>
    </div>
  );
}
