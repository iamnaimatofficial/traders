import Image from 'next/image';
import Link from 'next/link';
import { inkOf } from '@/lib/banner';
import { packPicture } from '@/lib/pack-picture';
import { cn } from '@/lib/utils';

const ALIGN = { left: 'text-left', center: 'text-center', right: 'text-right' };

function Poster({ item }) {
  const { style, heading, text, button, href, pos, bg, picture, alt, products } = item;
  const isPicture = style === 'picture';
  const words = (heading || text || button) && (
    <span className={cn('relative min-w-0', ALIGN[pos], isPicture ? 'max-w-[70%] self-end rounded-control px-4 py-3' : 'flex-[3_1_0] pb-4 lg:pb-6')} style={isPicture ? { background: bg } : undefined}>
      {heading && (
        <strong dir="auto" className="block text-xl leading-6.5 font-extrabold tracking-[-0.015em] wrap-anywhere lg:text-2xl lg:leading-7.5">
          {heading}
        </strong>
      )}
      {text && (
        <span dir="auto" className="block pt-1 wrap-anywhere">
          {text}
        </span>
      )}
      {button && <span className={cn('block font-bold underline underline-offset-3', isPicture ? 'pt-2' : 'pt-2.5 lg:pt-4')}>{button}</span>}
    </span>
  );
  return (
    <Link
      href={href}
      aria-label={words ? undefined : alt || 'See the offer'}
      style={{ background: isPicture ? undefined : bg, color: inkOf(item) }}
      className={cn(
        'relative flex h-full min-h-32 gap-4 overflow-hidden rounded-card lg:min-h-44.5',
        isPicture ? 'aspect-2/1 w-full bg-tint p-3 lg:p-4' : 'px-4 pt-4 lg:px-7 lg:pt-6',
        pos === 'right' && 'flex-row-reverse',
        pos === 'center' && (isPicture ? 'justify-center' : 'flex-col'),
      )}
    >
      {isPicture && <Image src={picture} alt={words ? alt : ''} fill sizes="(min-width: 64rem) 40rem, 100vw" className="object-cover" />}
      {words}
      {products.length > 0 && !isPicture && (
        <span className="flex flex-[2_1_0] items-end justify-center gap-2">
          {products.slice(0, 2).map((product) => (
            <Image key={product.id} src={packPicture(product)} alt="" width={110} height={146} unoptimized className="h-27 w-0 max-w-30 flex-1 object-contain object-bottom lg:h-36.5" />
          ))}
        </span>
      )}
    </Link>
  );
}

const COLUMNS = ['', '', 'lg:grid-cols-2', 'lg:grid-cols-3'];

/** The owner's offers, under the banner. They only advertise: prices always come from the products. */
export const Posters = ({ posters }) => (
  <section aria-label="Offers">
    <ul className={cn('grid gap-2.5 lg:gap-3', COLUMNS[posters.length])}>
      {posters.map((item) => (
        <li key={item.id}>
          <Poster item={item} />
        </li>
      ))}
    </ul>
  </section>
);
