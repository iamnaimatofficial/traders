import { ViewTransition } from 'react';
import Image from 'next/image';
import { cn } from '@/lib/utils';

export const isPhoto = (image) => !image.endsWith('.svg');

/** A drawing keeps the size it is given. A photo fills its place, and its white background takes the colour behind it. */
export const pictureLook = (image, drawing) => (!isPhoto(image) ? drawing : 'size-full object-contain p-1.5 mix-blend-multiply');

/** `morph` gives the picture an identity, so it grows from the card into the product's page. Use it once per product on a page. */
export function ProductPicture({ product, width, className, morph = false, ...props }) {
  const picture = (
    <Image
      src={product.image}
      alt=""
      width={width}
      height={Math.round(width * 1.35)}
      className={cn('h-auto object-contain', pictureLook(product.image, className), product.stock?.state === 'out' && 'opacity-50')}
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
