import { Minus, Plus, Trash2 } from 'lucide-react';
import { Input, Select } from '@/components/ui/field';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { RETURN_REASONS } from './returns.api';
import type { ReturnReason } from './returns.api';
import { GOES_TO, fromCents, quantityId, reasonId, toMilli, withPrice, withQuantity, withUnit } from './return-lines';
import type { Pricing, ReturnLine, WorkedLine } from './return-lines';

const STEP = 'grid h-10 w-8 shrink-0 place-items-center text-ink-muted transition hover:bg-surface-sunken hover:text-ink disabled:opacity-40';
const LABEL = 'text-caption text-ink-muted';

/** One item on its way back: how many, at what price, why, and where it goes. */
export function ReturnLineRow({
  line,
  worked,
  pricing,
  currency,
  checking,
  refusal,
  needsReason,
  onChange,
  onReason,
  onRemove,
  onNext,
}: {
  line: ReturnLine;
  worked: WorkedLine;
  pricing: Pricing;
  currency: string;
  /** True while what this customer paid is still being read. */
  checking: boolean;
  /** Why it cannot be returned, when it cannot. */
  refusal: string | undefined;
  /** Says "Choose why." once a save was tried without one. */
  needsReason: boolean;
  onChange: (line: ReturnLine) => void;
  onReason: (reason: ReturnReason) => void;
  onRemove: () => void;
  /** Enter in any field: on to what is missing, or the next item. */
  onNext: () => void;
}) {
  const quantity = toMilli(line.quantity) / 1000;
  const counted = quantity > 0;
  const step = (by: number) => onChange(withQuantity(line, String(Math.max(0, quantity + by) || ''), pricing));
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key !== 'Enter' || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    onNext();
  };

  return (
    <li className={cn('rounded-lg border p-3.5 transition', counted ? 'border-line-strong bg-surface' : 'border-line bg-surface-sunken/50')}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="font-semibold text-ink">{worked.name}</p>
          {refusal ? (
            <p role="alert" className="mt-0.5 text-body-sm font-medium text-danger">
              {refusal}
            </p>
          ) : (
            <p className={cn('mt-0.5 text-body-sm tabular', worked.warn && !checking ? 'font-medium text-warning' : 'text-ink-muted')}>
              {checking && !line.bill ? 'Checking what they paid…' : worked.hint}
            </p>
          )}
        </div>
        <p className={cn('shrink-0 pt-px font-bold tabular', counted ? 'text-ink' : 'text-ink-subtle')}>{formatMoney(fromCents(worked.cents), currency)}</p>
        <button
          type="button"
          onClick={onRemove}
          aria-label={`Remove ${worked.name}`}
          className="-mr-1.5 -mt-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-md text-ink-muted transition hover:bg-danger-surface hover:text-danger"
        >
          <Trash2 aria-hidden className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2.5 sm:grid-cols-[auto_6.5rem_minmax(0,1fr)_auto]">
        <div className="grid gap-1">
          <span aria-hidden className={LABEL}>
            Quantity
          </span>
          <div className="flex items-center gap-1.5">
            <div className="flex shrink-0 items-center overflow-hidden rounded-control border border-input bg-surface">
              <button type="button" className={STEP} disabled={!counted} onClick={() => step(-1)} aria-label={`One less ${worked.name}`}>
                <Minus aria-hidden className="h-3.5 w-3.5" />
              </button>
              <input
                id={quantityId(line.key)}
                value={line.quantity}
                placeholder="0"
                inputMode="decimal"
                autoComplete="off"
                aria-label={`Quantity of ${worked.name}`}
                aria-invalid={refusal !== undefined || undefined}
                onFocus={(event) => event.target.select()}
                onChange={(event) => onChange(withQuantity(line, event.target.value, pricing))}
                onKeyDown={onKeyDown}
                className="h-10 w-12 border-x border-input bg-surface-sunken text-center font-bold tabular placeholder:font-normal placeholder:text-ink-subtle focus:bg-surface"
              />
              <button type="button" className={STEP} disabled={quantity >= worked.max} onClick={() => step(1)} aria-label={`One more ${worked.name}`}>
                <Plus aria-hidden className="h-3.5 w-3.5" />
              </button>
            </div>
            {worked.units.length > 1 ? (
              <Select
                value={worked.unit.unitId}
                aria-label={`Unit of ${worked.name}`}
                className="h-10 w-[4.75rem] px-2 text-body-sm"
                onChange={(event) => onChange(withUnit(line, event.target.value, pricing))}
              >
                {worked.units.map((unit) => (
                  <option key={unit.unitId} value={unit.unitId} disabled={line.bill !== null && toMilli(unit.conversion) > toMilli(line.bill.item.left)}>
                    {unit.name}
                  </option>
                ))}
              </Select>
            ) : (
              <span className="w-[4.75rem] shrink-0 pl-1 text-body-sm text-ink-muted">{worked.unit.name}</span>
            )}
          </div>
        </div>

        <div className="grid gap-1">
          <span aria-hidden className={LABEL}>
            Price
          </span>
          <Input
            value={line.typed ?? worked.unit.price}
            inputMode="decimal"
            autoComplete="off"
            aria-label={`Price of ${worked.name}`}
            className="h-10 px-2.5 text-right tabular"
            onFocus={(event) => event.target.select()}
            onChange={(event) => onChange(withPrice(line, event.target.value, pricing))}
            onKeyDown={onKeyDown}
          />
        </div>

        <div className="grid gap-1 max-sm:col-span-2">
          <span aria-hidden className={LABEL}>
            Reason
          </span>
          <Select
            id={reasonId(line.key)}
            value={line.reason}
            aria-label={`Reason ${worked.name} was returned`}
            aria-invalid={needsReason || undefined}
            className="h-10 px-2.5"
            onChange={(event) => onReason(event.target.value as ReturnReason)}
            onKeyDown={onKeyDown}
          >
            <option value="" disabled>
              Choose
            </option>
            {RETURN_REASONS.map((reason) => (
              <option key={reason.value} value={reason.value}>
                {reason.label}
              </option>
            ))}
          </Select>
          {needsReason && <p className="text-body-sm font-medium text-danger">Choose why.</p>}
        </div>

        <div className="grid gap-1 max-sm:col-span-2">
          <span aria-hidden className={LABEL}>
            Goes to
          </span>
          <SegmentedControl
            label={`Where ${worked.name} goes`}
            size="md"
            className="h-10 w-fit"
            value={line.restock ? 'stock' : 'loss'}
            options={[...GOES_TO]}
            onChange={(value) => onChange({ ...line, restock: value === 'stock' })}
          />
        </div>
      </div>
    </li>
  );
}

