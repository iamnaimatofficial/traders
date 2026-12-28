import Image from 'next/image';
import { formatRupees } from '@/lib/money';
import { count } from '@/lib/words';

export const OrderLines = ({ lines }) => (
  <ul>
    {lines.map((line) => (
      <li key={line.key} className="flex items-center gap-3 border-b border-dashed border-[#c9cfdd] py-2.75 text-[15px] leading-5">
        <span style={{ background: line.tint }} className="grid h-13 w-11 shrink-0 place-items-center rounded-[9px]">
          <Image src={line.image} alt="" width={32} height={43} className="w-8" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">{line.name}</span>
          <span className="text-sm text-quiet">
            {count(line.quantity, line.unitName)} at {formatRupees(line.price)}
          </span>
        </span>
        <span className="font-semibold whitespace-nowrap">{formatRupees(line.sum)}</span>
      </li>
    ))}
  </ul>
);
