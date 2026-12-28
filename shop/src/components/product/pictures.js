import Image from 'next/image';

/** Small pictures of what is in an order. */
export const Pictures = ({ lines, most = 4 }) => (
  <span className="flex gap-1.5">
    {lines.slice(0, most).map((line) => (
      <span key={line.key} style={{ background: line.tint }} className="grid h-12 w-10.5 shrink-0 place-items-center rounded-[9px]">
        <Image src={line.image} alt="" width={29} height={39} className="w-7.25" />
      </span>
    ))}
    {lines.length > most && <span className="grid h-12 w-10.5 place-items-center rounded-[9px] bg-canvas text-sm font-semibold text-quiet">+{lines.length - most}</span>}
  </span>
);
