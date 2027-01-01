import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Plus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { ProductImage } from '@/components/ui/product-image';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { cn } from '@/lib/cn';
import { formatMoney, formatQuantity } from '@/lib/format';
import { searchProducts, sellingUnitsOf } from '@/features/stock/product-options';
import type { ProductOption } from '@/features/stock/product-options';
import { RETURN_REASONS } from './returns.api';
import type { ReturnReason } from './returns.api';
import { GOES_TO, fromCents, newLine, refusals, toMilli, withPrice, withQuantity, withReason, withUnit, work } from './return-lines';
import type { Pricing, ReturnLine } from './return-lines';

/**
 * Find product for a return: the same two steps as the picker on New sale, with the reason
 * and where the goods go added to the second.
 *
 * What this customer bought before comes first in the list, and is all that can be chosen. The reason is remembered, so a
 * box of expired goods is a product and a number each.
 */

const MAX_RESULTS = 40;

export interface ReturnProductPickerProps {
  products: readonly ProductOption[];
  pricing: Pricing;
  /** What is on the return already: it counts towards what they bought. */
  lines: readonly ReturnLine[];
  currency: string;
  /** What was typed in the scan box when it matched nothing. */
  initialTerm: string;
  reason: ReturnReason | '';
  onAdd: (line: ReturnLine) => void;
  onClose: () => void;
}

/** Mounted only while open, so each opening starts clean. */
export function ReturnProductPicker({ products, pricing, lines, currency, initialTerm, reason, onAdd, onClose }: ReturnProductPickerProps) {
  const [term, setTerm] = useState(initialTerm);
  const [highlight, setHighlight] = useState(0);
  const [line, setLine] = useState<ReturnLine | null>(null);
  const [lastReason, setLastReason] = useState(reason);
  const [asked, setAsked] = useState(false);
  const [lastAdded, setLastAdded] = useState<string | null>(null);

  const searchRef = useRef<HTMLInputElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const reasonsRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();

  const results = useMemo(() => {
    const found = searchProducts(products, term);
    const known = (product: ProductOption) => (pricing.sold?.has(product.id) ? 0 : 1);
    return found.sort((a, b) => known(a) - known(b)).slice(0, MAX_RESULTS);
  }, [products, term, pricing.sold]);

  const choosing = line === null;
  useEffect(() => {
    const field = choosing ? searchRef.current : quantityRef.current;
    field?.focus();
    if (!choosing) field?.select();
  }, [choosing]);

  useEffect(() => {
    const active = results[highlight];
    if (!choosing || !active) return;
    listRef.current?.querySelector(`[id="${CSS.escape(`${listId}-${active.id}`)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlight, results, choosing, listId]);

  const neverSold = (product: ProductOption) => pricing.sold !== null && !pricing.sold.has(product.id);

  const choose = (product: ProductOption) => {
    if (neverSold(product)) return;
    setAsked(false);
    setLine(newLine(product.id, product.baseUnitId, lastReason));
  };

  const focusReason = () => reasonsRef.current?.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();

  const pickReason = (next: ReturnReason) => {
    setLine((current) => current && withReason(current, next));
    setLastReason(next);
    requestAnimationFrame(focusReason);
  };

  const worked = line ? work(line, pricing, currency) : null;
  const refusal = line ? refusals([...lines, line], pricing).get(line.key) : undefined;

  const add = () => {
    if (!line || !worked) return;
    if (toMilli(line.quantity) === 0 || refusal) {
      quantityRef.current?.focus();
      return;
    }
    if (line.reason === '') {
      setAsked(true);
      focusReason();
      return;
    }
    onAdd(line);
    setLastAdded(`${line.quantity} ${worked.unit.name} ${worked.name}`);
    setLine(null);
    setTerm('');
    setHighlight(0);
  };

  const moveUnit = (step: number) => {
    if (!line || !worked) return;
    const index = worked.units.indexOf(worked.unit);
    const next = worked.units[index + step];
    if (next) setLine(withUnit(line, next.unitId, pricing));
  };

  const onSearchKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlight((index) => Math.max(0, Math.min(index + (event.key === 'ArrowDown' ? 1 : -1), results.length - 1)));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const product = results[highlight];
      if (product) choose(product);
    }
  };

  /** The up and down keys change the unit while the cursor stays in the number. */
  const onNumberKey = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      moveUnit(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      add();
    }
  };

  const onReasonKey = (event: React.KeyboardEvent) => {
    const index = RETURN_REASONS.findIndex((entry) => entry.value === line?.reason);
    const next = /^[1-6]$/.test(event.key)
      ? RETURN_REASONS[Number(event.key) - 1]
      : event.key === 'ArrowRight'
        ? RETURN_REASONS[Math.min(index + 1, RETURN_REASONS.length - 1)]
        : event.key === 'ArrowLeft'
          ? RETURN_REASONS[Math.max(index - 1, 0)]
          : undefined;
    if (next) {
      event.preventDefault();
      pickReason(next.value);
    } else if (event.key === 'Enter' && line?.reason) {
      event.preventDefault();
      add();
    }
  };

  const missing = asked && line?.reason === '';

  return (
    <Dialog
      open
      // Escape and the close button step back first, as they do on New sale.
      onClose={() => (line ? setLine(null) : onClose())}
      title="Add products"
      description={
        line
          ? `Set the quantity${worked && worked.units.length > 1 ? ', choose a unit with ↑ ↓' : ''}, press Enter, then 1 to 6 for the reason. Esc goes back.`
          : 'Type to search, ↑ ↓ to move, Enter to choose, Esc to close.'
      }
      size="md"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3 text-caption text-ink-muted">
          <span role="status" aria-live="polite">
            {lastAdded ? `Added ${lastAdded}. Search for the next product.` : 'Ctrl+P opens this from anywhere on the return.'}
          </span>
          <span className="inline-flex items-center gap-1 max-sm:hidden">
            <CornerDownLeft aria-hidden className="h-3.5 w-3.5" /> Enter {line ? 'adds' : 'chooses'}
          </span>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 p-4">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <Input
            ref={searchRef}
            role="combobox"
            aria-label="Search products"
            aria-expanded={choosing}
            aria-controls={listId}
            aria-activedescendant={choosing && results[highlight] ? `${listId}-${results[highlight].id}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            className="pl-9"
            placeholder="Search product by name, SKU or barcode…"
            value={term}
            disabled={!choosing}
            onChange={(event) => {
              setTerm(event.target.value);
              setHighlight(0);
            }}
            onKeyDown={onSearchKey}
          />
        </div>

        {line && worked ? (
          <div className="grid grid-cols-1 gap-4 rounded-md border border-line bg-surface p-4">
            <div>
              <p className="font-semibold text-ink">{worked.name}</p>
              {refusal ? (
                <p role="alert" className="mt-0.5 text-body-sm font-medium text-danger">
                  {refusal}
                </p>
              ) : (
                <p className={cn('mt-0.5 text-body-sm tabular', worked.warn ? 'font-medium text-warning' : 'text-ink-muted')}>{worked.hint}</p>
              )}
            </div>

            <div role="listbox" aria-label={`Units for ${worked.name}`} className="flex flex-wrap gap-1.5">
              {worked.units.map((unit) => {
                const chosen = unit.unitId === worked.unit.unitId;
                return (
                  <button
                    key={unit.unitId}
                    type="button"
                    role="option"
                    aria-selected={chosen}
                    onClick={() => {
                      setLine(withUnit(line, unit.unitId, pricing));
                      quantityRef.current?.focus();
                    }}
                    className={cn(
                      'rounded-full border px-3.5 py-2 text-caption font-medium transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                      chosen ? 'border-transparent bg-primary text-primary-foreground' : 'border-line text-ink-muted hover:bg-surface-sunken hover:text-ink',
                    )}
                  >
                    {unit.name}
                    {toMilli(unit.conversion) > 1000 && ` (${formatQuantity(unit.conversion)} ${worked.baseName})`}
                    <span className="ml-2 font-semibold tabular">{formatMoney(unit.price, currency)}</span>
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-[7rem_8rem_auto] sm:justify-start">
              <label className="grid grid-cols-1 gap-1 text-caption font-medium text-ink-muted">
                Quantity
                <Input
                  ref={quantityRef}
                  inputMode="decimal"
                  autoComplete="off"
                  className="font-bold tabular"
                  value={line.quantity}
                  onChange={(event) => setLine(withQuantity(line, event.target.value, pricing))}
                  onKeyDown={onNumberKey}
                />
              </label>
              <label className="grid grid-cols-1 gap-1 text-caption font-medium text-ink-muted">
                Price a {worked.unit.name}
                <Input
                  inputMode="decimal"
                  autoComplete="off"
                  className="text-right tabular"
                  value={line.typed ?? worked.unit.price}
                  onFocus={(event) => event.target.select()}
                  onChange={(event) => setLine(withPrice(line, event.target.value, pricing))}
                  onKeyDown={onNumberKey}
                />
              </label>
              <div className="grid grid-cols-1 gap-1 text-caption font-medium text-ink-muted max-sm:col-span-2">
                Goes to
                <SegmentedControl
                  label="Goes to"
                  size="md"
                  className="h-11 w-fit"
                  value={line.restock ? 'stock' : 'loss'}
                  options={[...GOES_TO]}
                  onChange={(value) => setLine({ ...line, restock: value === 'stock' })}
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-1.5">
              <span className="text-caption font-medium text-ink-muted">Why was it returned?</span>
              <div
                ref={reasonsRef}
                role="radiogroup"
                aria-label="Why was it returned?"
                aria-invalid={missing || undefined}
                onKeyDown={onReasonKey}
                className="flex flex-wrap gap-1.5"
              >
                {RETURN_REASONS.map((entry, index) => {
                  const chosen = entry.value === line.reason;
                  return (
                    <button
                      key={entry.value}
                      type="button"
                      role="radio"
                      aria-checked={chosen}
                      tabIndex={chosen || (line.reason === '' && index === 0) ? 0 : -1}
                      onClick={() => pickReason(entry.value)}
                      className={cn(
                        'inline-flex h-10 items-center gap-2 rounded-control border bg-surface px-3 text-body-sm font-medium transition-colors',
                        chosen ? 'border-focus text-ink ring-1 ring-focus' : 'border-line text-ink-muted hover:border-line-strong hover:text-ink',
                      )}
                    >
                      <kbd aria-hidden className="text-[10px] text-ink-subtle max-sm:hidden">
                        {index + 1}
                      </kbd>
                      {entry.label}
                    </button>
                  );
                })}
              </div>
              {missing && (
                <p role="alert" className="text-body-sm font-medium text-danger">
                  Choose why it was returned.
                </p>
              )}
            </div>

            <div className="flex items-end justify-between gap-3 border-t border-line-subtle pt-3">
              <p className="text-caption font-medium text-ink-muted">
                Line total
                <span className="block text-h2 text-ink tabular" aria-label="Line total">
                  {formatMoney(fromCents(worked.cents), currency)}
                </span>
              </p>
              <div className="flex gap-2">
                <Button variant="ghost" onClick={() => setLine(null)}>
                  Back
                </Button>
                <Button onClick={add} disabled={refusal !== undefined}>
                  <Plus aria-hidden className="h-4 w-4" />
                  Add to return
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div ref={listRef} id={listId} role="listbox" aria-label="Products" className="grid max-h-[55vh] grid-cols-1 gap-1 overflow-y-auto">
            {results.length === 0 && <p className="px-3 py-6 text-center text-sm text-ink-muted">No product matches “{term}”.</p>}
            {results.map((product, index) => {
              const active = index === highlight;
              const unsold = neverSold(product);
              const history = pricing.bought?.get(product.id);
              const units = sellingUnitsOf(product).map((unit) => ({ name: unit.unitName, price: history?.prices[unit.unitId] ?? unit.sellingPrice }));
              const prices = units.map((unit) => Number(unit.price));
              const low = Math.min(...prices);
              const high = Math.max(...prices);
              return (
                <div
                  key={product.id}
                  id={`${listId}-${product.id}`}
                  role="option"
                  aria-selected={active}
                  aria-disabled={unsold || undefined}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => choose(product)}
                  className={cn(
                    'flex items-center gap-3 rounded-md px-3 py-2 text-sm',
                    unsold ? 'cursor-not-allowed text-ink-muted' : 'cursor-pointer',
                    active && (unsold ? 'bg-surface-sunken' : 'bg-primary text-primary-foreground'),
                    !active && 'hover:bg-surface-sunken',
                  )}
                >
                  <ProductImage src={product.imagePath} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{product.name}</span>
                    <span className={cn('block truncate text-caption', active && !unsold ? 'opacity-90' : 'text-ink-muted')}>
                      {unsold ? 'Never sold to this customer' : units.map((unit) => unit.name).join(' / ')}
                      {history && `, bought ${formatQuantity(history.bought)} ${product.unit}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-right font-semibold tabular">
                    {low === high ? formatMoney(low, currency) : `${formatMoney(low, currency)} – ${formatMoney(high, currency)}`}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Dialog>
  );
}
