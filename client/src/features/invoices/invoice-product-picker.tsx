import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Package, Search } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { Input, Select } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { availableIn, searchProducts, sellingUnitsOf } from '@/features/stock/product-options';
import type { ProductOption, SellingUnit } from '@/features/stock/product-options';
import { computeTotals } from './invoice-totals';
import type { LineDiscountType } from './invoices.api';

/**
 * The quick product picker — Ctrl+P on the sale screen.
 *
 * Built for a cashier who never touches the mouse: type to search, ↑/↓ to move,
 * Enter to take the highlighted product, then say how many. After an add the
 * search is cleared and focused so the next item goes straight in, and the
 * dialog stays open until Esc.
 *
 * ## The whole line is entered here
 *
 * Unit, quantity and discount are all settled at the moment the product is
 * chosen, rather than the product being dropped onto the invoice at a quantity
 * of one and corrected in the table afterwards. Billing five bags at a rupee off
 * is one pass through this dialog instead of an add followed by two hunts for
 * the right cell.
 *
 * The keyboard carries the whole step: the quantity box holds focus, ↑/↓ change
 * the unit under it, Enter adds, Esc goes back to the search. Nothing here needs
 * the mouse, and nothing needs Tab.
 *
 * ## What the list shows
 *
 * The product's name and its price, and nothing else. SKUs, barcodes and stock
 * figures are all *searchable* — they are what the box matches on — but printed
 * on every row they turned the list into a wall of small grey text that had to
 * be read past to find a name. Stock appears once the product is chosen, where
 * it is about to matter, beside the unit it is counted in.
 *
 * The list is a listbox by role, with `aria-activedescendant` on the input, so
 * a screen reader hears the highlighted row without focus ever leaving the
 * search box.
 */

const MAX_RESULTS = 40;

/** The line as the picker has it so far. */
export interface PickedLine {
  quantity: string;
  discountType: LineDiscountType;
  discountValue: string;
}

const EMPTY_LINE: PickedLine = { quantity: '1', discountType: 'AMOUNT', discountValue: '' };

export interface InvoiceProductPickerProps {
  open: boolean;
  onClose: () => void;
  products: readonly ProductOption[];
  currency: string;
  /** Called for every add; the picker stays open for the next product. */
  onPick: (product: ProductOption, unit: SellingUnit, line: PickedLine) => void;
}

export function InvoiceProductPicker({ open, onClose, products, currency, onPick }: InvoiceProductPickerProps) {
  const [term, setTerm] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [chosen, setChosen] = useState<ProductOption | null>(null);
  const [unitHighlight, setUnitHighlight] = useState(0);
  const [line, setLine] = useState<PickedLine>(EMPTY_LINE);
  const [lastAdded, setLastAdded] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const quantityRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const unitListId = useId();

  const results = useMemo(() => searchProducts(products, term).slice(0, MAX_RESULTS), [products, term]);
  const units = chosen ? sellingUnitsOf(chosen) : [];
  const unit = units[unitHighlight] ?? units[0];

  // The input is mounted with the dialog, so it can be focused on open.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  /*
   * Keeps the highlighted row in view.
   *
   * The arrow keys moved the highlight but never the scroll position, so past
   * the eighth result the selection walked off the bottom of the box and the
   * list appeared frozen — the single most reported thing about this dialog.
   * `block: 'nearest'` scrolls only when the row is actually out of view, so a
   * highlight moving within the visible rows does not jolt the list.
   */
  useEffect(() => {
    if (chosen || !open) return;
    const active = results[highlight];
    if (!active) return;
    listRef.current?.querySelector(`[id="${CSS.escape(`${listId}-${active.id}`)}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [highlight, results, chosen, open, listId]);

  // Entering the quantity step puts the cursor in the quantity box with its
  // value selected, so typing a number replaces the 1 rather than appending.
  useEffect(() => {
    if (chosen) {
      quantityRef.current?.focus();
      quantityRef.current?.select();
    } else {
      inputRef.current?.focus();
    }
  }, [chosen]);

  const close = () => {
    setTerm('');
    setHighlight(0);
    setChosen(null);
    setLine(EMPTY_LINE);
    setLastAdded(null);
    onClose();
  };

  const take = () => {
    if (!chosen || !unit) return;
    // A blank quantity is the operator moving on without typing one; one is
    // what they meant, and refusing the add here would only send them back to
    // the box to type what the field already showed.
    const quantity = line.quantity.trim() === '' ? '1' : line.quantity.trim();
    onPick(chosen, unit, { ...line, quantity, discountValue: line.discountValue.trim() });
    setLastAdded(`${quantity} × ${chosen.name} · ${unit.unitName}`);
    setChosen(null);
    setTerm('');
    setHighlight(0);
    setUnitHighlight(0);
    setLine(EMPTY_LINE);
  };

  const choose = (product: ProductOption) => {
    setUnitHighlight(0);
    setLine(EMPTY_LINE);
    setChosen(product);
  };

  const back = () => {
    setChosen(null);
    setLine(EMPTY_LINE);
  };

  const onSearchKey = (event: React.KeyboardEvent<HTMLInputElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setHighlight((index) => Math.min(index + 1, Math.max(results.length - 1, 0)));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setHighlight((index) => Math.max(index - 1, 0));
        break;
      case 'Enter': {
        event.preventDefault();
        const product = results[highlight];
        if (product) choose(product);
        break;
      }
      case 'Escape':
        event.preventDefault();
        close();
        break;
      default:
        break;
    }
  };

  /**
   * The quantity step's keys, shared by every field in it.
   *
   * ↑/↓ move the unit rather than the caret: the fields hold numbers typed left
   * to right, so the vertical keys are free, and a cashier changing "5 pieces"
   * to "5 cartons" should not have to leave the box they are already in.
   */
  const onStepKey = (event: React.KeyboardEvent<HTMLElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        if (units.length < 2) break;
        event.preventDefault();
        setUnitHighlight((index) => Math.min(index + 1, units.length - 1));
        break;
      case 'ArrowUp':
        if (units.length < 2) break;
        event.preventDefault();
        setUnitHighlight((index) => Math.max(index - 1, 0));
        break;
      case 'Enter':
        event.preventDefault();
        take();
        break;
      case 'Escape':
        event.preventDefault();
        back();
        break;
      default:
        break;
    }
  };

  // Display only, and only for the one line being entered — the same arithmetic
  // the sale screen and the server use, so the figure previewed here is the one
  // that lands on the invoice.
  const preview = unit ? computeTotals([{ ...line, unitPrice: unit.sellingPrice }], '0', '0') : null;

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Add products"
      description={
        chosen
          ? 'Set the quantity, choose a unit with ↑ ↓, Enter to add. Esc goes back.'
          : 'Type to search, ↑ ↓ to move, Enter to choose, Esc to close.'
      }
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3 text-caption text-ink-muted">
          <span role="status" aria-live="polite">
            {lastAdded ? `Added ${lastAdded}. Search for the next product.` : 'Ctrl+P opens this picker from anywhere on the sale.'}
          </span>
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft aria-hidden className="h-3.5 w-3.5" /> Enter {chosen ? 'adds' : 'chooses'}
          </span>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-3 p-4">
        <div className="relative">
          <Search aria-hidden className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-muted" />
          <Input
            ref={inputRef}
            id={`${listId}-search`}
            role="combobox"
            aria-label="Search products"
            aria-expanded={!chosen}
            aria-controls={listId}
            aria-activedescendant={!chosen && results[highlight] ? `${listId}-${results[highlight].id}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            className="pl-9"
            placeholder="Search product by name, SKU or barcode…"
            value={term}
            disabled={chosen !== null}
            onChange={(event) => {
              setTerm(event.target.value);
              setHighlight(0);
            }}
            onKeyDown={onSearchKey}
          />
        </div>

        {chosen && unit ? (
          <div className="grid grid-cols-1 gap-3 rounded-md border border-line bg-surface p-3">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <p className="font-medium text-ink">{chosen.name}</p>
              {/* Stock, at the moment it matters: counted in the unit about to
                  be sold, not in a base unit the cashier is not handling. */}
              <p className="text-caption text-ink-muted">{availableIn(chosen, unit).label}</p>
            </div>

            {units.length > 1 && (
              <div
                id={unitListId}
                role="listbox"
                aria-label={`Units for ${chosen.name}`}
                aria-activedescendant={`${unitListId}-${unit.unitId}`}
                className="flex flex-wrap gap-1"
              >
                {units.map((candidate, index) => (
                  <button
                    key={candidate.unitId}
                    id={`${unitListId}-${candidate.unitId}`}
                    type="button"
                    role="option"
                    aria-selected={index === unitHighlight}
                    onClick={() => setUnitHighlight(index)}
                    className={cn(
                      'rounded-full border px-3 py-1.5 text-caption font-medium transition-colors',
                      'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                      index === unitHighlight
                        ? 'border-transparent bg-primary text-primary-foreground'
                        : 'border-line text-ink-muted hover:bg-surface-sunken hover:text-ink',
                    )}
                  >
                    {candidate.unitName}
                    {candidate.isBase ? '' : ` · ${candidate.conversion} ${chosen.unit}`}
                    <span className="ml-1.5 opacity-80">{formatMoney(candidate.sellingPrice, currency)}</span>
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <label className="grid grid-cols-1 gap-1 text-caption font-medium text-ink-muted">
                Quantity
                <Input
                  ref={quantityRef}
                  inputMode="decimal"
                  autoComplete="off"
                  value={line.quantity}
                  onChange={(event) => setLine((current) => ({ ...current, quantity: event.target.value }))}
                  onKeyDown={onStepKey}
                />
              </label>

              <label className="grid grid-cols-1 gap-1 text-caption font-medium text-ink-muted">
                Discount
                <Input
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="0.00"
                  value={line.discountValue}
                  onChange={(event) => setLine((current) => ({ ...current, discountValue: event.target.value }))}
                  onKeyDown={onStepKey}
                />
              </label>

              <label className="grid grid-cols-1 gap-1 text-caption font-medium text-ink-muted">
                Discount type
                <Select
                  value={line.discountType}
                  onChange={(event) =>
                    setLine((current) => ({ ...current, discountType: event.target.value as LineDiscountType }))
                  }
                  onKeyDown={onStepKey}
                >
                  <option value="AMOUNT">Amount</option>
                  <option value="PERCENT">Percent</option>
                </Select>
              </label>

              <p className="grid grid-cols-1 gap-1 text-caption font-medium text-ink-muted">
                Line total
                <span className="tabular text-h2 text-ink" aria-label="Line total">
                  {formatMoney(preview?.lines[0]?.total ?? '0', currency)}
                </span>
              </p>
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={take}
                className="rounded-md bg-primary px-4 py-2 text-body-sm font-semibold text-primary-foreground transition-colors hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
              >
                Add to sale
              </button>
            </div>
          </div>
        ) : (
          <div
            ref={listRef}
            id={listId}
            role="listbox"
            aria-label="Products"
            className="grid grid-cols-1 max-h-[55vh] gap-1 overflow-y-auto"
          >
            {results.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-ink-muted">No product matches “{term}”.</p>
            )}
            {results.map((product, index) => {
              const productUnits = sellingUnitsOf(product);
              const base = productUnits[0] as SellingUnit;
              const prices = productUnits.map((candidate) => Number(candidate.sellingPrice));
              const priceLabel =
                productUnits.length === 1
                  ? formatMoney(base.sellingPrice, currency)
                  : `${formatMoney(String(Math.min(...prices)), currency)} – ${formatMoney(String(Math.max(...prices)), currency)}`;
              return (
                <div
                  key={product.id}
                  id={`${listId}-${product.id}`}
                  role="option"
                  aria-selected={index === highlight}
                  className={cn(
                    'flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-sm',
                    index === highlight ? 'bg-primary text-primary-foreground' : 'hover:bg-surface-sunken',
                  )}
                  onMouseEnter={() => setHighlight(index)}
                  onClick={() => choose(product)}
                >
                  <span className="grid grid-cols-1 h-10 w-10 shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-surface">
                    {product.imagePath ? (
                      <img src={product.imagePath} alt="" className="h-full w-full object-cover" />
                    ) : (
                      <Package aria-hidden className="h-4 w-4 text-ink-muted" />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{product.name}</span>
                    {productUnits.length > 1 && (
                      <span
                        className={cn('block truncate text-caption', index === highlight ? 'opacity-90' : 'text-ink-muted')}
                      >
                        {productUnits.map((candidate) => candidate.unitName).join(' / ')}
                      </span>
                    )}
                  </span>
                  <span className="tabular shrink-0 text-right font-semibold">{priceLabel}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Dialog>
  );
}
