import { formatRupees } from '@/lib/money';
import { count } from '@/lib/words';
import { ProductPicture } from '@/components/product/product-picture';
import { useLineProduct } from '@/components/shop-provider';
import { Total } from '@/components/total';

export function OrderLines({ lines }) {
  const productOf = useLineProduct();
  return (
    <ul>
      {lines.map((line, index) => (
        <li key={`${line.key} ${index}`} className="flex items-center gap-3 border-t border-line py-2.5 first:border-t-0">
          <ProductPicture product={productOf(line)} width={40} small className="h-11.5 w-10 shrink-0" />
          <span className="min-w-0 flex-1">
            <strong className="block leading-5 wrap-anywhere">{line.name}</strong>
            <span className="text-sm leading-5 text-quiet">
              {count(line.quantity, line.unitName)} at {formatRupees(line.price)}
            </span>
          </span>
          <strong className="whitespace-nowrap">{formatRupees(line.sum)}</strong>
        </li>
      ))}
    </ul>
  );
}

/** The total, and above it what the shop took off. */
export const OrderTotal = ({ order }) => (
  <>
    {order.discount > 0 && (
      <p className="flex items-baseline justify-between gap-3 border-t border-line py-2.5 text-leaf">
        <span>Discount</span>
        <span className="font-bold">− {formatRupees(order.discount)}</span>
      </p>
    )}
    <Total amount={formatRupees(order.total)} className="border-t border-line pt-3" />
  </>
);
