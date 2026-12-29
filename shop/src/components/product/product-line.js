import { formatRupees } from '@/lib/money';
import { sellingUnit } from '@/lib/stock';
import { one } from '@/lib/words';
import { AddToCart } from './add-to-cart';
import { IntentLink } from './intent-link';
import { ProductPicture } from './product-picture';

/** A product on one line, for short lists. `note` says something else than its price. */
export function ProductLine({ product, unit = sellingUnit(product), note, label = 'Add', first }) {
  return (
    <li className="flex items-center gap-3 border-t border-line py-3 first:border-t-0">
      <ProductPicture product={product} width={52} small className="h-15 w-13 shrink-0" />
      <div className="min-w-0 flex-1">
        <IntentLink href={`/product/${product.slug}`} className="block leading-5 font-bold underline-offset-3 wrap-anywhere hover:underline">
          {product.name}
        </IntentLink>
        <span className="block text-sm leading-5 text-quiet">{note ?? `${formatRupees(unit.price)} ${one(unit.word)}`}</span>
      </div>
      <AddToCart product={product} unit={unit} variant="outline" label={label} first={first} className="shrink-0" />
    </li>
  );
}
