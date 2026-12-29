import { useLineProduct } from '@/components/shop-provider';
import { ProductPicture } from './product-picture';

/** Small pictures of what is in an order. */
export function Pictures({ lines, most = 4 }) {
  const productOf = useLineProduct();
  return (
    <span className="flex gap-2">
      {lines.slice(0, most).map((line, index) => (
        <ProductPicture key={`${line.key} ${index}`} product={productOf(line)} width={44} small className="h-13 w-11 shrink-0" />
      ))}
      {lines.length > most && <span className="grid h-13 w-11 place-items-center rounded-sm bg-tint text-sm font-bold text-quiet">+{lines.length - most}</span>}
    </span>
  );
}
