import Image from 'next/image';
import { NAVY, shelfOf } from '@/lib/banner';
import { formatRupees } from '@/lib/money';
import { packPicture } from '@/lib/pack-picture';
import { sellingUnit } from '@/lib/stock';
import { cn } from '@/lib/utils';
import { IntentLink } from '@/components/product/intent-link';

const ON_PHONE = 3;

/** The packs of a banner, standing on a shelf edge with today's price under each. */
export function Shelf({ products, bg, first }) {
  const middle = (count, index) => count > 2 && index === Math.floor(count / 2);
  return (
    <ul style={{ '--shelf': shelfOf(bg), '--packs': products.length, '--packs-phone': Math.min(ON_PHONE, products.length) }} className="mx-auto grid w-full max-w-(--widest) grid-cols-[repeat(var(--packs-phone),minmax(0,1fr))] [--widest:calc(var(--packs-phone)*11rem)] lg:grid-cols-[repeat(var(--packs),minmax(0,1fr))] lg:[--widest:calc(var(--packs)*13rem)]">
      {products.map((product, index) => {
        const unit = sellingUnit(product);
        return (
          <li key={product.id} className={cn('group/pack flex min-w-0', index >= ON_PHONE && 'max-lg:hidden')}>
            <IntentLink href={`/product/${product.slug}`} className="flex w-full flex-col justify-end">
              <Image
                src={packPicture(product)}
                alt=""
                width={150}
                height={206}
                unoptimized
                loading={first ? 'eager' : 'lazy'}
                fetchPriority={first ? 'high' : 'low'}
                className={cn('h-28 w-full object-contain object-bottom px-1.25 lg:h-51.5 lg:px-1.75', middle(Math.min(ON_PHONE, products.length), index) && 'max-lg:h-31.5', middle(products.length, index) && 'lg:h-58')}
              />
              <span className="block bg-(--shelf) px-1.25 py-1.75 group-first/pack:rounded-l-[3px] group-first/pack:pl-3.5 group-last/pack:rounded-r-[3px] group-last/pack:pr-3.5 max-lg:group-nth-3/pack:rounded-r-[3px] max-lg:group-nth-3/pack:pr-3.5 lg:px-1.75">
                <span style={{ color: NAVY }} className="block rounded-xs bg-white px-1 py-1 text-center text-xs leading-4 lg:text-[13px] lg:leading-4.5">
                  <span className="sr-only">{product.name}, </span>
                  <strong className="block text-sm leading-4.5 font-extrabold lg:text-[17px] lg:leading-5.5">{formatRupees(unit.price)}</strong>
                  {unit.name}
                </span>
              </span>
            </IntentLink>
          </li>
        );
      })}
    </ul>
  );
}
