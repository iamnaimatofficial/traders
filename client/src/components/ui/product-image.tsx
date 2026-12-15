import { useState } from 'react';
import type { ReactNode } from 'react';
import { Package } from 'lucide-react';
import { cn } from '@/lib/cn';
import { PictureImg } from './picture-img';

const SIZES = {
  /** Beside a name in a dense list. */
  sm: 'h-10 w-8',
  /** A row in the product picker. */
  md: 'h-14 w-12',
  /** A line on an invoice or the sale screen, where the goods should be recognised at a glance. */
  lg: 'h-16 w-14',
} as const;

export interface ProductImageProps {
  src: string | null | undefined;
  /** Leave empty when the product's name is printed beside it, so it is not read out twice. */
  alt?: string;
  size?: keyof typeof SIZES;
  className?: string;
}

/**
 * A product's picture, small, in a list or a table.
 *
 * `object-contain`, never `cover`: a photo of a bag of rice or a carton is cropped by
 * `cover` to a square slice of the middle, which is exactly the part of the label that
 * says what it is. Contained, the whole picture is there, with the sunken background
 * showing at the edges where it does not fill the box.
 *
 * A product without a picture, or whose file is missing on the server, gets a package icon rather than an empty box, so a row
 * of mixed products still lines up.
 */
export function ProductImage({ src, alt = '', size = 'sm', className }: ProductImageProps) {
  // Remembers which address failed, so a new `src` gets a fresh attempt.
  const [failed, setFailed] = useState<string | null>(null);
  const shown = src && failed !== src ? src : null;

  return (
    <span
      className={cn(
        'relative grid shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-surface-sunken',
        SIZES[size],
        className,
      )}
    >
      {shown ? (
        // Filled to the box with absolute positioning, not a percentage height: inside a
        // grid cell a percentage resolves against the picture's own natural size, so a
        // tall or wide photo outgrows the box and gets clipped to its top.
        <PictureImg
          src={shown}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(shown)}
          className="absolute inset-0 h-full w-full object-contain p-0.5"
        />
      ) : (
        <Package aria-hidden className="h-4 w-4 text-ink-muted" />
      )}
    </span>
  );
}

/**
 * A picture that shows `fallback` instead when its file cannot be loaded.
 *
 * For the large previews on the product screens, where the stored path can point at
 * a file that is no longer on the server. A broken-image glyph says nothing; the
 * fallback says there is no picture.
 */
export function ImageWithFallback({
  src,
  alt,
  className,
  fallback,
}: {
  src: string;
  alt: string;
  className?: string;
  fallback: ReactNode;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  if (failed === src) return <>{fallback}</>;
  return <PictureImg src={src} alt={alt} className={className} onError={() => setFailed(src)} />;
}
