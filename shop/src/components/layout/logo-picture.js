'use client';

import { useState } from 'react';
import Image from 'next/image';
import { cn } from '@/lib/utils';

/** The logo of the business. If it does not load, the letters of the name stand in. */
export function LogoPicture({ src, onDark, children }) {
  const [broken, setBroken] = useState(null);
  if (broken === src) return children;
  return (
    <Image
      src={src}
      alt=""
      width={160}
      height={44}
      loading="eager"
      // It can fail before the page is ready to hear of it.
      ref={(node) => node?.complete && node.naturalWidth === 0 && setBroken(src)}
      onError={() => setBroken(src)}
      className={cn('h-10 w-auto max-w-24 shrink-0 object-contain lg:h-11 lg:max-w-32', onDark && 'rounded-sm bg-white p-1')}
    />
  );
}
