import { useState } from 'react';
import type { ReactNode } from 'react';
import { Minus, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Field, Input, Textarea } from '@/components/ui/field';
import { SummaryRow } from '@/components/ui/layout';
import { ProductImage } from '@/components/ui/product-image';
import { EmptyState } from '@/components/ui/states';
import { formatMoney } from '@/lib/format';
import { cartTotals, sameLine } from './cart';
import type { CartLine, OrderDraft } from './cart';

interface OrderProps {
  draft: OrderDraft;
  currency: string;
  onChange: (patch: Partial<OrderDraft>) => void;
}

/** The lines of the order being taken: the part that scrolls. */
export function OrderCart({ draft, currency, onChange }: OrderProps) {
  const totals = cartTotals(draft);

  const setQuantity = (line: CartLine, quantity: string) =>
    onChange({ lines: draft.lines.map((entry) => (sameLine(entry, line) ? { ...entry, quantity } : entry)) });
  const remove = (line: CartLine) => onChange({ lines: draft.lines.filter((entry) => !sameLine(entry, line)) });

  if (draft.lines.length === 0) {
    return <EmptyState compact description="Tap a product to add it to the order." />;
  }

  return (
    <div className="grid grid-cols-1 gap-3 pb-3">
      <ul className="divide-y divide-line">
        {draft.lines.map((line, index) => {
          const name = `${line.productName}, ${line.unitName}`;
          const amount = Number(line.quantity) || 0;
          return (
            <li key={`${line.productId}:${line.unitId}`} className="flex gap-3 py-3">
              <ProductImage src={line.imagePath} size="md" />
              <div className="grid min-w-0 flex-1 grid-cols-1 gap-1.5">
                <div className="flex items-start gap-2">
                  <div className="grid min-w-0 flex-1 grid-cols-1">
                    <span className="text-body-sm font-semibold text-ink">{line.productName}</span>
                    <span className="tabular text-caption text-ink-muted">
                      {formatMoney(line.unitPrice, currency)} / {line.unitName}
                      {Number(line.discountValue) > 0 &&
                        ` · discount ${line.discountType === 'PERCENT' ? `${line.discountValue}%` : formatMoney(line.discountValue, currency)}`}
                    </span>
                  </div>
                  <Button size="sm" variant="danger-soft" aria-label={`Remove ${name}`} onClick={() => remove(line)}>
                    <Trash2 aria-hidden className="h-4 w-4" />
                  </Button>
                </div>
                <div className="flex items-center gap-1.5">
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label={`One less ${name}`}
                    disabled={amount <= 1}
                    onClick={() => setQuantity(line, String(Math.round((amount - 1) * 1000) / 1000))}
                  >
                    <Minus aria-hidden className="h-4 w-4" />
                  </Button>
                  <Input
                    aria-label={`Quantity of ${name}`}
                    inputMode="decimal"
                    className="h-10 w-14 px-1 text-center sm:h-9"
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
                    <Plus aria-hidden className="h-4 w-4" />
                  </Button>
                  <span className="tabular ml-auto whitespace-nowrap text-body-sm font-semibold">
                    {formatMoney(totals.lines[index]?.total ?? '0', currency)}
                  </span>
                </div>
              </div>
            </li>
          );
        })}
      </ul>

      <Field label="Note for the office">
        {(control) => (
          <Textarea
            {...control}
            dir="auto"
            rows={2}
            className="min-h-16"
            value={draft.notes}
            onChange={(event) => onChange({ notes: event.target.value })}
          />
        )}
      </Field>
    </div>
  );
}

/**
 * What the order comes to and the button that sends it. It sits outside the part
 * that scrolls, so it is on screen however long the order gets.
 *
 * An order being changed is the same footer with its own button, no Clear, and
 * `canSend` off until something is different.
 */
export function OrderFooter({
  draft,
  currency,
  onChange,
  error,
  notice,
  sending,
  onSend,
  onClear,
  sendLabel = 'Send order',
  canSend = true,
}: OrderProps & {
  error: string | null;
  /** Something to read before sending, above any error. */
  notice?: ReactNode;
  sending: boolean;
  onSend: () => void;
  onClear?: () => void;
  sendLabel?: string;
  canSend?: boolean;
}) {
  const [clearing, setClearing] = useState(false);
  const totals = cartTotals(draft);
  const off = Number(totals.itemDiscount) + Number(totals.discount);
  const cash = Number(draft.cashReceived) || 0;
  const empty = draft.lines.length === 0;

  return (
    <div data-order-footer className="grid grid-cols-1 gap-2">
      {notice}
      {error && <Callout tone="danger">{error}</Callout>}
      {!empty && (
        <>
          <label className="flex items-center justify-between gap-3 text-body-sm text-ink-muted">
            Order discount
            <Input
              inputMode="decimal"
              placeholder="0"
              className="h-10 w-28 text-right sm:h-9"
              disabled={sending}
              value={draft.discount}
              onChange={(event) => onChange({ discount: event.target.value.replace(/[^\d.]/g, '') })}
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-body-sm text-ink-muted">
            Cash received
            <Input
              inputMode="decimal"
              placeholder="0"
              className="h-10 w-28 text-right sm:h-9"
              disabled={sending}
              value={draft.cashReceived}
              onChange={(event) => onChange({ cashReceived: event.target.value.replace(/[^\d.]/g, '') })}
            />
          </label>
          {off > 0 && (
            <p className="tabular text-right text-caption text-ink-muted">
              Subtotal {formatMoney(totals.subtotal, currency)}, discount - {formatMoney(off, currency)}
            </p>
          )}
          <SummaryRow strong className="text-h3" label="Total" value={formatMoney(totals.total, currency)} />
          {cash > 0 && (
            <SummaryRow
              className="text-body-sm"
              label="Left to pay"
              value={formatMoney(Math.max(Number(totals.total) - cash, 0), currency)}
            />
          )}
        </>
      )}
      <div className="flex gap-2">
        {!empty && onClear && (
          // Two taps: a thumb that slips here would otherwise throw the whole order away.
          <Button
            variant="danger-soft"
            disabled={sending}
            onBlur={() => setClearing(false)}
            onClick={() => {
              if (clearing) onClear();
              setClearing(!clearing);
            }}
          >
            {clearing ? 'Clear all?' : 'Clear'}
          </Button>
        )}
        <Button className="flex-1" onClick={onSend} loading={sending} disabled={empty || !canSend}>
          {sendLabel}
        </Button>
      </div>
    </div>
  );
}
