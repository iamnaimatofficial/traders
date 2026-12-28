import Image from 'next/image';
import { useLinePicture } from '@/components/shop-provider';
import { pictureLook } from './product-picture';

/** Small pictures of what is in an order. */
export function Pictures({ lines, most = 4 }) {
  const pictureOf = useLinePicture();
  return (
    <span className="flex gap-1.5">
      {lines.slice(0, most).map((line, index) => {
        const { image, tint } = pictureOf(line);
        return (
          <span key={`${line.key} ${index}`} style={{ background: tint }} className="grid h-12 w-10.5 shrink-0 place-items-center overflow-hidden rounded-[9px]">
            <Image src={image} alt="" width={42} height={57} className={pictureLook(image, 'w-7.25')} />
          </span>
        );
      })}
      {lines.length > most && <span className="grid h-12 w-10.5 place-items-center rounded-[9px] bg-canvas text-sm font-semibold text-quiet">+{lines.length - most}</span>}
    </span>
  );
}
