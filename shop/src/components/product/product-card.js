import { formatRupees } from '@/lib/money';
import { cn } from '@/lib/utils';
import { IntentLink } from './intent-link';
import { PackBuy } from './pack-buy';
import { ProductPicture } from './product-picture';

/** "Rs 10 pack": what the shop's own customer pays for one. */
export const packPrice = ({ printed, category }) => (printed ? `${formatRupees(printed)} pack` : category.name);

/** One cell of the ruled sheet. */
export const ProductCard = ({ product, rank, className, eager = false, heading: Heading = 'h3' }) => (
  <article className={cn('relative flex min-w-0 flex-col gap-2.5 bg-white p-3 lg:p-4', className)}>
    <ProductPicture product={product} width={190} morph loading={eager ? 'eager' : 'lazy'} className="h-33 w-full lg:h-42" />
    {rank && (
      <span className="absolute top-3 left-0 min-w-7 rounded-r-sm bg-navy text-center text-sm leading-6.5 font-extrabold text-white lg:top-4">
        <span className="sr-only">Best seller number </span>
        {rank}
      </span>
    )}
    <div className="min-h-15">
      <Heading className="text-[15px] leading-5 font-bold wrap-anywhere">
        <IntentLink href={`/product/${product.slug}`} className="underline-offset-3 after:absolute after:inset-0 hover:underline">
          {product.name}
        </IntentLink>
      </Heading>
      <p className="pt-0.5 text-[13px] leading-4.5 text-quiet">{packPrice(product)}</p>
    </div>
    <PackBuy product={product} />
  </article>
);

export const ProductGrid = ({ products, eager = 0, heading, className }) => (
  <div className={cn('sheet grid-cols-2 sm:grid-cols-3 lg:grid-cols-4', className)}>
    {products.map((product, index) => (
      <ProductCard key={product.id} product={product} eager={index < eager} heading={heading} />
    ))}
  </div>
);

/** One row of up to five on a computer, as wide as it has products; on a phone it slides sideways. */
export const ProductRow = ({ products, ranked = false }) => (
  <ul style={{ '--cells': Math.min(products.length, 5) }} className="no-bar -mx-4 flex gap-px overflow-x-auto border-y border-line bg-line lg:mx-0 lg:grid lg:w-[calc(var(--cells)*20%)] lg:grid-cols-[repeat(var(--cells),minmax(0,1fr))] lg:overflow-hidden lg:rounded-card lg:border-x">
    {products.map((product, index) => (
      <li key={product.id} className="flex w-44 shrink-0 bg-white *:w-full lg:w-auto">
        <ProductCard product={product} rank={ranked ? index + 1 : undefined} />
      </li>
    ))}
    <li aria-hidden="true" className="flex-1 bg-white lg:hidden" />
  </ul>
);
