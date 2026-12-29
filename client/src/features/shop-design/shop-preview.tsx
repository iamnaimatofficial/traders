import type { ReactNode } from 'react';
import { ShoppingCart } from 'lucide-react';
import { PictureImg } from '@/components/ui/picture-img';
import { ProductImage } from '@/components/ui/product-image';
import type { Product } from '@/features/products/products.api';
import { cn } from '@/lib/cn';
import { formatQuantity } from '@/lib/format';
import { NAVY, WHITE, buttonColours, inkOf, isLive, shelfOf } from './design-rules';
import type { DesignItem, ShopDesign } from './shop-design.api';

/** The price on the shelf: of the largest pack that has one, as the shop shows it. */
function priceOf({ sellingPrice, units }: Product): string {
  const packs = [{ conversion: '1', sellingPrice }, ...units].filter((unit) => Number(unit.sellingPrice) > 0);
  const largest = packs.sort((a, b) => Number(b.conversion) - Number(a.conversion))[0];
  return largest ? `Rs ${formatQuantity(largest.sellingPrice)}` : '';
}

/** What the shop shows by itself while no banner is on: its best sellers, on navy. */
const ownBanner = (products: Product[]): DesignItem => ({
  id: 'own',
  on: true,
  style: 'products',
  heading: 'Order by the boora, the bundle or the packet',
  text: 'Today’s prices and live stock. Pay cash when your order arrives.',
  button: 'Shop all products',
  opens: { to: 'products', id: null },
  pos: 'left',
  bg: NAVY,
  ink: 'auto',
  products: products.filter(({ imagePath }) => imagePath).slice(0, 5).map(({ id }) => id),
  picture: null,
  phonePicture: null,
  alt: '',
  from: null,
  until: null,
});

const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' };

/**
 * The top of the online shop, drawn small, as it will look once published.
 *
 * Colours are written on the elements because the owner chooses them, and because the
 * shop does not follow the light and dark of this program.
 */
export function ShopPreview({
  design,
  products,
  today,
  phone,
  editing,
}: {
  design: ShopDesign;
  products: Product[];
  today: string;
  phone: boolean;
  /** The banner or poster being changed is shown even while it is off. */
  editing: string | null;
}) {
  const { line, banners, posters } = design;
  const hero = banners.find(({ id }) => id === editing) ?? banners.find((item) => isLive(item, today));
  const shownPosters = posters.filter((item) => item.id === editing || isLive(item, today));
  const find = (ids: string[]) => ids.flatMap((id) => products.find((product) => product.id === id) ?? []);

  return (
    <div
      className={cn('mx-auto overflow-hidden rounded-lg border border-line', phone ? 'w-80 max-w-full' : 'w-full')}
      style={{ background: '#F7F8FA', color: NAVY }}
    >
      {line.on && (
        <p dir="auto" className={cn('px-4 py-1.5 text-xs', ALIGN[line.pos])} style={{ background: line.bg, color: inkOf(line) }}>
          {line.text || '\u00a0'}
        </p>
      )}
      <div aria-hidden className="flex items-center gap-4 bg-white px-4 py-2.5 text-xs font-bold">
        <span className="flex items-center gap-2 text-sm font-extrabold">
          <span className="grid h-7 w-7 place-items-center rounded text-[11px]" style={{ background: NAVY, color: WHITE }}>
            NT
          </span>
          Naimat Traders
        </span>
        {!phone && <span className="flex h-8 flex-1 items-center rounded-md border border-[#8493A3] px-3 font-normal text-[#52657A]">Search by name, code or barcode</span>}
        {!phone && 'My orders'}
        <ShoppingCart className={cn('h-[18px] w-[18px]', phone && 'ml-auto')} />
      </div>
      <Banner item={hero ?? ownBanner(products)} products={find((hero ?? ownBanner(products)).products)} phone={phone} />
      {shownPosters.length > 0 && (
        <div className="grid gap-2.5 p-4" style={{ gridTemplateColumns: phone ? undefined : `repeat(${shownPosters.length}, minmax(0, 1fr))` }}>
          {shownPosters.map((item) => (
            <Poster key={item.id} item={item} products={find(item.products)} />
          ))}
        </div>
      )}
      {!hero && (
        <p className="px-4 pb-4 pt-3 text-center text-xs text-[#52657A]">No banner is on, so the shop shows its own, with your best sellers.</p>
      )}
    </div>
  );
}

function Banner({ item, products, phone }: { item: DesignItem; products: Product[]; phone: boolean }) {
  const words = (
    <>
      {item.heading && (
        <p dir="auto" className={cn('text-balance break-words font-extrabold leading-tight tracking-tight', phone ? 'text-[22px]' : 'text-[26px]')}>
          {item.heading}
        </p>
      )}
      {item.text && (
        <p dir="auto" className="pt-1.5 text-sm">
          {item.text}
        </p>
      )}
      {item.button && (
        <span className="mt-3 inline-flex min-h-9 items-center rounded-md px-4 text-sm font-bold" style={buttonColours(item)}>
          {item.button}
        </span>
      )}
    </>
  );
  const colours = { background: item.bg, color: inkOf(item) };

  if (item.style === 'picture') {
    const hasWords = Boolean(item.heading || item.text || item.button);
    const picture = (phone && item.phonePicture) || item.picture;
    return (
      <div
        className={cn('relative flex items-center overflow-hidden bg-[#D3DDE7] p-4', phone ? 'min-h-52' : 'aspect-[1600/520]')}
        style={{ justifyContent: item.pos === 'left' ? 'flex-start' : item.pos === 'right' ? 'flex-end' : 'center' }}
      >
        {picture ? (
          <PictureImg src={picture} alt={item.alt} className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 grid place-items-center text-sm font-semibold">Your picture fills this banner</span>
        )}
        {hasWords && (
          <div className={cn('relative max-w-[60%] rounded-md px-4 py-3.5', ALIGN[item.pos])} style={colours}>
            {words}
          </div>
        )}
      </div>
    );
  }

  const packs = products.slice(0, phone ? 3 : 5);
  const stacked = phone || item.pos === 'center' || packs.length === 0;
  return (
    <div
      className={cn('flex items-center', phone ? 'px-4 py-5' : 'px-6 py-7', stacked ? 'flex-col gap-4' : item.pos === 'right' ? 'flex-row-reverse gap-7' : 'gap-7')}
      style={colours}
    >
      <div className={cn('min-w-0', stacked ? 'w-full' : 'flex-[2_1_0]', item.pos === 'right' && packs.length > 0 ? 'text-left' : ALIGN[item.pos])}>{words}</div>
      {packs.length > 0 && (
        <div className={cn('min-w-0', stacked ? 'w-full' : 'flex-[3_1_0]')}>
          <div className="flex items-end justify-around gap-2 px-3">
            {packs.map((product) => (
              <ProductImage key={product.id} src={product.imagePath} alt={product.name} className={cn('w-auto max-w-24 flex-1 border-0 bg-transparent', phone ? 'h-24' : 'h-28')} />
            ))}
          </div>
          <div className="flex justify-around gap-2 rounded-sm px-3 py-1" style={{ background: shelfOf(item.bg) }}>
            {packs.map((product) => (
              <span key={product.id} className="max-w-24 flex-1 truncate rounded-sm bg-white text-center text-xs font-extrabold leading-5" style={{ color: NAVY }}>
                {priceOf(product)}
              </span>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

function Poster({ item, products }: { item: DesignItem; products: Product[] }) {
  const isPicture = item.style === 'picture';
  const hasWords = Boolean(item.heading || item.text || item.button);
  const words: ReactNode = hasWords && (
    <div className={cn('relative min-w-0', ALIGN[item.pos], isPicture ? 'max-w-[70%] self-end rounded-md px-3 py-2' : 'flex-1 pb-3.5')} style={isPicture ? { background: item.bg } : undefined}>
      <p dir="auto" className="break-words text-[17px] font-extrabold leading-snug">
        {item.heading}
      </p>
      {item.text && (
        <p dir="auto" className="pt-0.5 text-[13px]">
          {item.text}
        </p>
      )}
      {item.button && <p className="pt-2 text-[13px] font-bold underline">{item.button}</p>}
    </div>
  );
  return (
    <div
      className={cn('relative flex min-h-32 gap-2.5 overflow-hidden rounded-lg', isPicture ? 'aspect-[2/1] p-3' : 'px-3.5 pt-3.5', item.pos === 'right' && 'flex-row-reverse', item.pos === 'center' && (isPicture ? 'justify-center' : 'flex-col'))}
      style={{ background: isPicture ? '#D3DDE7' : item.bg, color: isPicture && !hasWords ? NAVY : inkOf(item) }}
    >
      {isPicture &&
        (item.picture ? (
          <PictureImg src={item.picture} alt={item.alt} className="absolute inset-0 h-full w-full object-cover" />
        ) : (
          <span className="absolute inset-0 grid place-items-center text-sm font-semibold text-[#10273A]">Your picture</span>
        ))}
      {words}
      {!isPicture && products.length > 0 && (
        <div className="flex flex-1 items-end justify-center gap-1.5">
          {products.slice(0, 2).map((product) => (
            <ProductImage key={product.id} src={product.imagePath} alt={product.name} className="h-24 w-auto max-w-[72px] flex-1 border-0 bg-transparent" />
          ))}
        </div>
      )}
    </div>
  );
}
