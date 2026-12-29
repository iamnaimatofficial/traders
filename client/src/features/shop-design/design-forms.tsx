import { Trash2 } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Callout } from '@/components/ui/callout';
import { Combobox } from '@/components/ui/combobox';
import { DatePicker } from '@/components/ui/date-picker';
import { Field, FormAlert, Input, Select } from '@/components/ui/field';
import { ProductImage } from '@/components/ui/product-image';
import { SegmentedControl } from '@/components/ui/segmented-control';
import type { Product } from '@/features/products/products.api';
import { cn } from '@/lib/cn';
import { DesignPicture } from './design-picture';
import { COLOURS, isHardToRead, paletteOf } from './design-rules';
import type { ItemProblems, Palette } from './design-rules';
import type { DesignItem, Ink, ItemStyle, Position, ShopLook, TopLine } from './shop-design.api';

const STYLES: { value: ItemStyle; label: string }[] = [
  { value: 'products', label: 'My products' },
  { value: 'picture', label: 'My own picture' },
  { value: 'plain', label: 'Only text' },
];
const POSITIONS: { value: Position; label: string }[] = [
  { value: 'left', label: 'Left' },
  { value: 'center', label: 'Middle' },
  { value: 'right', label: 'Right' },
];
const INKS: { value: Ink; label: string }[] = [
  { value: 'auto', label: 'Automatic' },
  { value: 'white', label: 'White' },
  { value: 'dark', label: 'Dark' },
];
/** How many products are offered as pictures to press; the rest are found by name. */
const OFFERED = 11;

function Labelled({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid justify-items-start gap-1.5">
      <p className="text-sm font-medium text-foreground">{label}</p>
      {children}
    </div>
  );
}

function ColourChoice({ label, value, onChange }: { label: string; value: string; onChange: (colour: string) => void }) {
  return (
    <Labelled label={label}>
      <div role="group" aria-label={label} className="flex flex-wrap items-center gap-2">
        {COLOURS.map((colour) => {
          const chosen = colour.value === value.toUpperCase();
          return (
            <button
              key={colour.value}
              type="button"
              aria-label={colour.label}
              title={colour.label}
              aria-pressed={chosen}
              onClick={() => onChange(colour.value)}
              className={cn('h-11 w-11 rounded-control border border-input', chosen && 'ring-2 ring-ink ring-offset-2 ring-offset-surface')}
              style={{ background: colour.value }}
            />
          );
        })}
        <label className="flex h-11 cursor-pointer items-center gap-2 rounded-control border border-input pl-1.5 pr-3 text-body-sm font-semibold">
          <input type="color" value={value} onChange={(event) => onChange(event.target.value)} className="h-8 w-8 cursor-pointer border-0 bg-transparent p-0" />
          Any colour
        </label>
      </div>
    </Labelled>
  );
}

/** The colours of the whole shop and the words at the bottom of its pages. */
export function LookForm({ look, sells, onChange }: { look: ShopLook; sells: string; onChange: (next: Partial<ShopLook>) => void }) {
  const palette = paletteOf(look);
  return (
    <div className="grid gap-5">
      <div className="grid gap-5 xl:grid-cols-2">
        <ColourChoice label="Main colour" value={look.main} onChange={(main) => onChange({ main })} />
        <ColourChoice label="Second colour" value={look.second} onChange={(second) => onChange({ second })} />
      </div>
      {palette.main !== look.main.toUpperCase() && (
        <Callout tone="info" role="status">
          This main colour is too light for white words, so the shop uses a darker one. The preview shows it.
        </Callout>
      )}
      {palette.second !== look.second.toUpperCase() && (
        <Callout tone="info" role="status">
          This second colour is too dark for the words on it, so the shop uses a lighter one. The preview shows it.
        </Callout>
      )}
      <Field label="About your shop" description="Shown at the bottom of every page and on Google. Leave it empty to list what you sell.">
        {(control) => <Input {...control} dir="auto" maxLength={160} placeholder={sells} value={look.about} onChange={(event) => onChange({ about: event.target.value })} />}
      </Field>
      <p className="text-body-sm text-ink-muted">
        Your name, logo, phone numbers and address come from{' '}
        <Link to="/settings/business" className="font-semibold text-accent hover:underline">
          Business details
        </Link>
        .
      </p>
    </div>
  );
}

function Looks({ value, palette, onChange }: { value: Pick<TopLine, 'pos' | 'bg' | 'ink'>; palette: Palette; onChange: (next: Partial<Pick<TopLine, 'pos' | 'bg' | 'ink'>>) => void }) {
  return (
    <>
      <div className="flex flex-wrap gap-x-8 gap-y-5">
        <Labelled label="Text position">
          <SegmentedControl label="Text position" size="md" value={value.pos} options={POSITIONS} onChange={(pos) => onChange({ pos })} />
        </Labelled>
        <Labelled label="Text colour">
          <SegmentedControl label="Text colour" size="md" value={value.ink} options={INKS} onChange={(ink) => onChange({ ink })} />
        </Labelled>
      </div>
      <ColourChoice label="Background colour" value={value.bg} onChange={(bg) => onChange({ bg })} />
      {isHardToRead(value, palette) && (
        <Callout tone="warning" role="status">
          Hard to read. Choose Automatic, or another colour.
        </Callout>
      )}
    </>
  );
}

export function LineForm({ line, palette, unfinished, onChange }: { line: TopLine; palette: Palette; unfinished: boolean; onChange: (next: Partial<TopLine>) => void }) {
  return (
    <div className="grid gap-5">
      <Field label="Text" error={unfinished && line.on && !line.text.trim() ? 'Write the text, or turn the line off.' : undefined}>
        {(control) => <Input {...control} dir="auto" maxLength={120} value={line.text} onChange={(event) => onChange({ text: event.target.value })} />}
      </Field>
      <Looks value={line} palette={palette} onChange={onChange} />
    </div>
  );
}

export function ItemForm({
  item,
  palette,
  kind,
  products,
  productsError,
  uploadsEnabled,
  problems,
  onChange,
  onRemove,
}: {
  item: DesignItem;
  palette: Palette;
  kind: string;
  /** Everything in the online shop; undefined while it loads. */
  products: Product[] | undefined;
  productsError: string | undefined;
  uploadsEnabled: boolean;
  problems: ItemProblems;
  onChange: (next: Partial<DesignItem>) => void;
  onRemove: () => void;
}) {
  const isBanner = kind === 'banner';
  const categories = [...new Map((products ?? []).map(({ category }) => [category.id, category.name]))].sort(([, a], [, b]) => a.localeCompare(b));
  const { opens } = item;
  const options = (products ?? []).map(({ id, name, sku }) => ({ value: id, label: name, description: sku }));

  return (
    <div className="grid min-w-0 content-start gap-5 p-5">
      <Labelled label={isBanner ? 'Banner style' : 'Poster style'}>
        <SegmentedControl label={isBanner ? 'Banner style' : 'Poster style'} size="md" className="max-w-full overflow-x-auto" value={item.style} options={STYLES} onChange={(style) => onChange({ style })} />
      </Labelled>

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Heading" error={problems.heading}>
          {(control) => <Input {...control} dir="auto" maxLength={60} value={item.heading} onChange={(event) => onChange({ heading: event.target.value })} />}
        </Field>
        <Field label="Small text">
          {(control) => <Input {...control} dir="auto" maxLength={120} value={item.text} onChange={(event) => onChange({ text: event.target.value })} />}
        </Field>
        <Field label="Button text">
          {(control) => <Input {...control} dir="auto" maxLength={24} value={item.button} onChange={(event) => onChange({ button: event.target.value })} />}
        </Field>
        <Field label="Button opens" error={opens.to === 'product' ? undefined : problems.opens}>
          {(control) => (
            <Select
              {...control}
              value={opens.to === 'category' ? `category:${opens.id}` : opens.to}
              onChange={({ target }) =>
                onChange({
                  opens: target.value.startsWith('category:')
                    ? { to: 'category', id: target.value.slice('category:'.length) }
                    : { to: target.value as 'products' | 'quick' | 'product', id: null },
                })
              }
            >
              <option value="products">All products</option>
              <option value="quick">Quick order</option>
              <option value="product">One product</option>
              <optgroup label="A category">
                {categories.map(([id, name]) => (
                  <option key={id} value={`category:${id}`}>
                    {name}
                  </option>
                ))}
                {opens.to === 'category' && !categories.some(([id]) => id === opens.id) && (
                  <option value={`category:${opens.id}`}>{products ? 'A category with nothing in the shop' : 'Loading…'}</option>
                )}
              </optgroup>
            </Select>
          )}
        </Field>
        {opens.to === 'product' && (
          <Field label="Product it opens" span="full" error={problems.opens}>
            {(control) => <Combobox {...control} value={opens.id ?? ''} options={options} loading={!products} placeholder="Find a product" onChange={(id) => onChange({ opens: { to: 'product', id: id || null } })} />}
          </Field>
        )}
      </div>
      <p className="text-body-sm text-ink-muted">This only advertises. To change a price, open Products.</p>
      {productsError && <FormAlert>{productsError}</FormAlert>}

      {item.style === 'products' && (
        <ProductChoice most={isBanner ? 5 : 2} chosen={item.products} products={products} error={problems.products} onChange={(chosen) => onChange({ products: chosen })} />
      )}

      {item.style === 'picture' && !uploadsEnabled && (
        <Callout tone="info">This deployment does not store uploaded files, so a picture cannot be added here. Choose another style.</Callout>
      )}
      {item.style === 'picture' && uploadsEnabled && (
        <div className="grid gap-4">
          <div className="grid gap-3 xl:grid-cols-2">
            <DesignPicture label={isBanner ? 'Computer picture' : 'Picture'} size={isBanner ? '1600 x 520' : '800 x 400'} value={item.picture} error={problems.picture} onChange={(picture) => onChange({ picture })} />
            {isBanner && <DesignPicture label="Phone picture" size="800 x 800, optional" value={item.phonePicture} onChange={(phonePicture) => onChange({ phonePicture })} />}
          </div>
          <p className="text-body-sm text-ink-muted">If your picture already has words on it, leave the heading, small text and button empty.</p>
          <Field label="What the picture says" error={problems.alt}>
            {(control) => (
              <Input {...control} dir="auto" maxLength={160} placeholder="Read aloud to blind customers, and read by Google" value={item.alt} onChange={(event) => onChange({ alt: event.target.value })} />
            )}
          </Field>
        </div>
      )}

      <Looks value={item} palette={palette} onChange={onChange} />

      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Show from">{(control) => <DatePicker {...control} clearable value={item.from ?? ''} onChange={(from) => onChange({ from: from || null })} />}</Field>
        <Field label="Show until" error={problems.until}>
          {(control) => <DatePicker {...control} clearable value={item.until ?? ''} onChange={(until) => onChange({ until: until || null })} />}
        </Field>
      </div>
      <p className="-mt-2 text-body-sm text-ink-muted">Leave both empty to show it until you turn it off.</p>
      <Button variant="secondary" className="justify-self-start" onClick={onRemove}>
        <Trash2 aria-hidden className="h-4 w-4" />
        Remove this {kind}
      </Button>
    </div>
  );
}

function ProductChoice({
  most,
  chosen,
  products,
  error,
  onChange,
}: {
  most: number;
  chosen: string[];
  products: Product[] | undefined;
  error: string | undefined;
  onChange: (chosen: string[]) => void;
}) {
  // Changing the style of a poster can leave more chosen than it has room for.
  const full = chosen.length >= most;
  const pictured = (products ?? []).filter(({ imagePath }) => imagePath);
  const offered = [...pictured.filter(({ featured }) => featured), ...pictured.filter(({ featured }) => !featured)].slice(0, OFFERED).map(({ id }) => id);
  const shown = [...offered, ...chosen.filter((id) => !offered.includes(id))];

  return (
    <Labelled label={`Products to show, up to ${most}`}>
      {products && (
        <div className="flex flex-wrap gap-2">
          {shown.map((id) => {
            const product = products.find((each) => each.id === id);
            const name = product?.name ?? 'No longer in the shop';
            const isChosen = chosen.includes(id);
            return (
              <button
                key={id}
                type="button"
                aria-label={name}
                title={name}
                aria-pressed={isChosen}
                disabled={full && !isChosen}
                onClick={() => onChange(isChosen ? chosen.filter((each) => each !== id) : [...chosen, id])}
                className={cn('rounded-control border bg-white p-1 disabled:opacity-40', isChosen ? 'border-success ring-2 ring-success' : 'border-line')}
              >
                <ProductImage src={product?.imagePath} className="h-[3.75rem] w-[3.25rem] border-0 bg-transparent" />
              </button>
            );
          })}
        </div>
      )}
      <Combobox
        className="w-full max-w-sm"
        value=""
        loading={!products}
        disabled={full}
        placeholder={full ? `${most} chosen. Take one off to choose another.` : 'Find a product'}
        options={(products ?? []).filter(({ id }) => !chosen.includes(id)).map(({ id, name, sku }) => ({ value: id, label: name, description: sku }))}
        onChange={(id) => id && onChange([...chosen, id])}
      />
      {error && (
        <p role="alert" className="text-caption font-medium text-danger">
          {error}
        </p>
      )}
    </Labelled>
  );
}
