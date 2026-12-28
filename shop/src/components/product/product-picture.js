import { ViewTransition } from 'react';
import Image from 'next/image';
import { cn } from '@/lib/utils';

/** `morph` gives the picture an identity, so it grows from the card into the product's page. Use it once per product on a page. */
export function ProductPicture({ product, width, className, morph = false, ...props }) {
  const picture = (
    <Image
      src={product.image}
      alt=""
      width={width}
      height={Math.round(width * 1.35)}
      className={cn('h-auto object-contain', product.stock?.state === 'out' && 'opacity-50', className)}
      {...props}
    />
  );
  return morph ? (
    <ViewTransition name={`product-${product.id}`} share="morph" default="none">
      {picture}
    </ViewTransition>
  ) : (
    picture
  );
}
