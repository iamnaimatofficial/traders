import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CornerDownLeft, Package, Search } from 'lucide-react';
import { Dialog } from '@/components/ui/dialog';
import { Input } from '@/components/ui/field';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format';
import { availableIn, searchProducts, sellingUnitsOf } from '@/features/stock/product-options';
import type { ProductOption, SellingUnit } from '@/features/stock/product-options';

/**
 * The quick product picker — Ctrl+P on the sale screen.
 *
 * Built for a cashier who never touches the mouse: type to search, ↑/↓ to
 * move, Enter to take. A product with one unit is added on Enter; one with
 * several shows its units as a second step, ↑/↓ and Enter again. After an
 * add the search is cleared and focused so the next item goes straight in,
 * and the dialog stays open until Esc.
 *
 * The list is a listbox by role, with `aria-activedescendant` on the input, so
 * a screen reader hears the highlighted row without focus ever leaving the
 * search box.
 */

const MAX_RESULTS = 40;

export interface InvoiceProductPickerProps {
  open: boolean;
  onClose: () => void;
  products: readonly ProductOption[];
  currency: string;
  /** Called for every add; the picker stays open for the next product. */
  onPick: (product: ProductOption, unit: SellingUnit) => void;
}

export function InvoiceProductPicker({ open, onClose, products, currency, onPick }: InvoiceProductPickerProps) {
  const [term, setTerm] = useState('');
  const [highlight, setHighlight] = useState(0);
  const [chosen, setChosen] = useState<ProductOption | null>(null);
  const [unitHighlight, setUnitHighlight] = useState(0);
  const [lastAdded, setLastAdded] = useState<string | null>(null);

  const inputRef = useRef<HTMLInputElement>(null);
  const unitListRef = useRef<HTMLDivElement>(null);
  const listId = useId();
  const unitListId = useId();

  const results = useMemo(() => searchProducts(products, term).slice(0, MAX_RESULTS), [products, term]);
  const units = chosen ? sellingUnitsOf(chosen) : [];

  // The input is mounted with the dialog, so it can be focused on open.
  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  // The unit list takes focus when it appears, and hands it back when it goes.
  useEffect(() => {
    if (chosen) unitListRef.current?.focus();
    else inputRef.current?.focus();
  }, [chosen]);

  const close = () => {
    setTerm('');
    setHighlight(0);
    setChosen(null);
    setLastAdded(null);
    onClose();
  };

  const take = (product: ProductOption, unit: SellingUnit) => {
    onPick(product, unit);
    setLastAdded(`${product.name} · ${unit.unitName}`);
    setChosen(null);
    setTerm('');
    setHighlight(0);
    setUnitHighlight(0);
  };

  const choose = (product: ProductOption) => {
    const candidates = sellingUnitsOf(product);
    if (candidates.length === 1 && candidates[0]) {
      take(product, candidates[0]);
      return;
    }
    setUnitHighlight(0);
    setChosen(product);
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

  const onUnitKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        setUnitHighlight((index) => Math.min(index + 1, units.length - 1));
        break;
      case 'ArrowUp':
        event.preventDefault();
        setUnitHighlight((index) => Math.max(index - 1, 0));
        break;
      case 'Enter': {
        event.preventDefault();
        const unit = units[unitHighlight];
        if (chosen && unit) take(chosen, unit);
        break;
      }
      case 'Escape':
      case 'Backspace':
        event.preventDefault();
        setChosen(null);
        break;
      default:
        break;
    }
  };

  return (
    <Dialog
      open={open}
      onClose={close}
      title="Add products"
      description="Type to search, ↑ ↓ to move, Enter to add, Esc to close."
      size="lg"
      footer={
        <div className="flex flex-wrap items-center justify-between gap-3 text-caption text-ink-muted">
          <span role="status" aria-live="polite">
            {lastAdded ? `Added ${lastAdded}. Search for the next product.` : 'Ctrl+P opens this picker from anywhere on the sale.'}
          </span>
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft aria-hidden className="h-3.5 w-3.5" /> Enter adds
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

        {chosen ? (
          <div
            ref={unitListRef}
            id={unitListId}
            role="listbox"
            tabIndex={0}
            aria-label={`Units for ${chosen.name}`}
            aria-activedescendant={units[unitHighlight] ? `${unitListId}-${units[unitHighlight].unitId}` : undefined}
            className="grid grid-cols-1 gap-1 rounded-md border border-line bg-surface p-2 outline-none focus-visible:ring-2 focus-visible:ring-primary"
            onKeyDown={onUnitKey}
          >
            <p className="px-2 py-1 text-caption text-ink-muted">
              <span className="font-medium text-ink">{chosen.name}</span> — choose a unit. Esc goes back.
            </p>
            {units.map((unit, index) => {
              const stock = availableIn(chosen, unit);
              return (
                <div
                  key={unit.unitId}
                  id={`${unitListId}-${unit.unitId}`}
                  role="option"
                  aria-selected={index === unitHighlight}
                  className={cn(
                    'flex cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2 text-sm',
                    index === unitHighlight ? 'bg-primary text-primary-foreground' : 'hover:bg-surface-sunken',
                  )}
                  onMouseEnter={() => setUnitHighlight(index)}
                  onClick={() => take(chosen, unit)}
                >
                  <span className="font-medium">
                    {unit.unitName}
                    {unit.isBase ? '' : ` · ${unit.conversion} ${chosen.unit}`}
                  </span>
                  <span className="flex items-center gap-4 text-caption">
                    <span className={index === unitHighlight ? 'opacity-90' : 'text-ink-muted'}>{stock.label}</span>
                    <span className="tabular font-semibold">{formatMoney(unit.sellingPrice, currency)}</span>
                  </span>
                </div>
              );
            })}
          </div>
        ) : (
          <div id={listId} role="listbox" aria-label="Products" className="grid grid-cols-1 max-h-[55vh] gap-1 overflow-y-auto">
            {results.length === 0 && (
              <p className="px-3 py-6 text-center text-sm text-ink-muted">No product matches “{term}”.</p>
            )}
            {results.map((product, index) => {
              const productUnits = sellingUnitsOf(product);
              const base = productUnits[0] as SellingUnit;
              const prices = productUnits.map((unit) => Number(unit.sellingPrice));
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
                    <span className={cn('block truncate text-caption', index === highlight ? 'opacity-90' : 'text-ink-muted')}>
                      {product.sku}
                      {product.barcode ? ` · ${product.barcode}` : ''} · {availableIn(product, base).label}
                      {productUnits.length > 1 ? ` · ${productUnits.map((unit) => unit.unitName).join(' / ')}` : ''}
                    </span>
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
