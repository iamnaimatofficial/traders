import { Package } from 'lucide-react';
import { cn } from '@/lib/cn';

const SIZES = {
  /** Beside a name in a dense list. */
  sm: 'h-10 w-14',
  /** A row in the product picker. */
  md: 'h-14 w-20',
  /** A line on an invoice or the sale screen, where the goods should be recognised at a glance. */
  lg: 'h-16 w-24',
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
 * A product without a picture gets a package icon rather than an empty box, so a row
 * of mixed products still lines up.
 */
export function ProductImage({ src, alt = '', size = 'sm', className }: ProductImageProps) {
  return (
    <span
      className={cn(
        'relative grid shrink-0 place-items-center overflow-hidden rounded-md border border-line bg-surface-sunken',
        SIZES[size],
        className,
      )}
    >
      {src ? (
        // Filled to the box with absolute positioning, not a percentage height: inside a
        // grid cell a percentage resolves against the picture's own natural size, so a
        // tall or wide photo outgrows the box and gets clipped to its top.
        <img src={src} alt={alt} loading="lazy" className="absolute inset-0 h-full w-full object-contain p-0.5" />
      ) : (
        <Package aria-hidden className="h-4 w-4 text-ink-muted" />
      )}
    </span>
  );
}
