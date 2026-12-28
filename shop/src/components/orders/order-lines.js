import Image from 'next/image';
import { formatRupees } from '@/lib/money';
import { count } from '@/lib/words';
import { pictureLook } from '@/components/product/product-picture';
import { useLinePicture } from '@/components/shop-provider';
import { Total } from '@/components/slip';

export function OrderLines({ lines }) {
  const pictureOf = useLinePicture();
  return (
    <ul>
      {lines.map((line, index) => {
        const { image, tint } = pictureOf(line);
        return (
          <li key={`${line.key} ${index}`} className="flex items-center gap-3 border-b border-dashed border-[#c9cfdd] py-2.75 text-[15px] leading-5">
            <span style={{ background: tint }} className="grid h-13 w-11 shrink-0 place-items-center overflow-hidden rounded-[9px]">
              <Image src={image} alt="" width={44} height={59} className={pictureLook(image, 'w-8')} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{line.name}</span>
              <span className="text-sm text-quiet">
                {count(line.quantity, line.unitName)} at {formatRupees(line.price)}
              </span>
            </span>
            <span className="font-semibold whitespace-nowrap">{formatRupees(line.sum)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** The total, and above it what the shop took off. */
export const OrderTotal = ({ order }) => (
  <>
    {order.discount > 0 && (
      <p className="flex items-baseline justify-between gap-3 pt-3 text-[15px] leading-5.5 text-leaf">
        <span>Discount</span>
        <span className="font-semibold">− {formatRupees(order.discount)}</span>
      </p>
    )}
    <Total amount={formatRupees(order.total)} />
  </>
);
