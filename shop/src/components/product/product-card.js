import { formatRupees } from '@/lib/money';
import { sellingUnit } from '@/lib/stock';
import { one } from '@/lib/words';
import { cn } from '@/lib/utils';
import { AddToCart } from './add-to-cart';
import { IntentLink } from './intent-link';
import { ProductPicture } from './product-picture';
import { StockLabel } from './stock-label';

/** On a phone the button sits on the picture, within reach of a thumb; on a computer it is the last row. */
export function ProductCard({ product, className, eager = false, heading: Heading = 'h3' }) {
  const unit = sellingUnit(product);
  const others = product.units.filter((each) => each !== unit);
  return (
    <article className={cn('group panel relative flex flex-col overflow-hidden', className)}>
      <div style={{ background: product.tint }} className="mx-px mt-px flex h-[158px] justify-center rounded-t-[15px] pt-2 lg:h-50 lg:items-center lg:pt-0">
        <ProductPicture
          product={product}
          width={122}
          morph
          loading={eager ? 'eager' : 'lazy'}
          className="w-[98px] self-start transition-transform duration-200 group-hover:-translate-y-1 lg:w-[122px] lg:self-center"
        />
      </div>
      <div className="flex flex-1 flex-col gap-1.5 px-3 pt-2.5 pb-3.25 lg:gap-2.5 lg:p-3.5">
        <div className="flex-1">
          <Heading className="text-[15px] leading-4.75 font-semibold lg:leading-5">
            <IntentLink href={`/product/${product.slug}`} className="after:absolute after:inset-0">
              {product.name}
            </IntentLink>
          </Heading>
          <p className="pt-0.5 text-[13px] leading-4.5 text-quiet">{unit.name}</p>
        </div>
        <div className="flex flex-col items-start gap-1 lg:gap-0.5">
          <p className="text-[13px] leading-5.5 text-quiet lg:text-sm">
            <span className="text-[17px] font-extrabold tracking-[-0.016em] text-ink lg:text-[19px]">{formatRupees(unit.price)}</span> {one(unit.word)}
          </p>
          {others.length > 0 && <p className="text-[13px] leading-4.5 text-quiet">{others.map((each) => `${formatRupees(each.price)} ${one(each.word)}`).join(', ')}</p>}
          <StockLabel product={product} />
        </div>
        <div className="max-lg:absolute max-lg:inset-x-2 max-lg:top-[107px] max-lg:pointer-events-none max-lg:*:pointer-events-auto lg:relative">
          <AddToCart product={product} />
        </div>
      </div>
    </article>
  );
}

export const ProductGrid = ({ products, eager = 0, heading }) => (
  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-[repeat(auto-fill,minmax(13.25rem,1fr))] lg:gap-4">
    {products.map((product, index) => (
      <ProductCard key={product.id} product={product} eager={index < eager} heading={heading} />
    ))}
  </div>
);

/** One row that slides sideways on a phone and is a grid on a computer. */
export const ProductRow = ({ products }) => (
  <div className="no-bar -mx-4 flex gap-3 overflow-x-auto px-4 py-0.5 lg:mx-0 lg:grid lg:grid-cols-5 lg:gap-4 lg:overflow-visible lg:p-0">
    {products.map((product) => (
      <ProductCard key={product.id} product={product} className="w-[166px] shrink-0 lg:w-auto" />
    ))}
  </div>
);
