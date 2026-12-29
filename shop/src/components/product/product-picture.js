import { ViewTransition } from 'react';
import Image from 'next/image';
import { NO_PICTURE } from '@/lib/pos-products';
import { cn } from '@/lib/utils';
import { CategoryIcon } from '@/components/category-icon';

/**
 * The whole pack, never cut off, in the place `className` gives it. `width` is about how wide it is shown.
 * `morph` gives the picture an identity, so it grows from the card into the product's page. Use it once per product on a page.
 */
export function ProductPicture({ product, width, className, morph = false, small = false, ...props }) {
  const faded = product.stock?.state === 'out' && 'opacity-50';
  const picture =
    product.image === NO_PICTURE ? (
      <span className={cn('flex flex-col items-center justify-center gap-1.5 rounded-sm bg-tint text-blue', className)}>
        <CategoryIcon name={product.category.name} className={small ? 'size-6.5' : 'size-13'} strokeWidth={1.3} />
        {!small && <span className="text-[13px] leading-4.5 text-quiet">Photo coming</span>}
      </span>
    ) : (
      <Image src={product.image} alt="" width={width} height={Math.round(width * 1.35)} className={cn('object-contain', faded, className)} {...props} />
    );
  return morph ? (
    <ViewTransition name={`product-${product.id}`} share="morph" default="none">
      {picture}
    </ViewTransition>
  ) : (
    picture
  );
}
