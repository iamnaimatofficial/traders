import Image from 'next/image';
import Link from 'next/link';
import { packPicture } from '@/lib/pack-picture';
import { count } from '@/lib/words';
import { cn } from '@/lib/utils';
import { CategoryIcon } from '@/components/category-icon';
import { SectionTitle } from './section-title';

/** The category with the most products leads, with its packs. On a phone they are all one size, five in a row. */
export function Categories({ categories, packs }) {
  const [largest, ...others] = categories.toSorted((a, b) => b.count - a.count);
  const inLargest = packs.filter(({ category }) => category.slug === largest.slug).slice(0, 5);
  const oneLeftOver = others.length % 2 === 1;
  return (
    <section>
      <SectionTitle title="Shop by category" />
      <ul className="grid grid-cols-5 gap-x-2 gap-y-3 lg:grid-cols-[2fr_1.15fr_1.15fr] lg:gap-3">
        <li className="lg:row-span-2">
          <Tile category={largest} packs={inLargest} large />
        </li>
        {others.map((category, index) => (
          <li key={category.slug} className={cn(others.length < 4 && oneLeftOver && index === others.length - 1 && 'lg:col-span-2')}>
            <Tile category={category} />
          </li>
        ))}
      </ul>
    </section>
  );
}

const Tile = ({ category: { slug, name, count: inside }, packs = [], large = false }) => (
  <Link
    href={`/category/${slug}`}
    className={cn(
      'group flex h-full min-w-0 flex-col items-center gap-1.5 rounded-card text-center lg:text-left',
      large ? 'lg:items-stretch lg:justify-between lg:gap-4 lg:overflow-hidden lg:bg-blue lg:px-6 lg:pt-6 lg:text-white' : 'lg:flex-row lg:gap-4 lg:border lg:border-line lg:bg-white lg:px-5 lg:py-4.5',
    )}
  >
    <span aria-hidden="true" className={cn('grid aspect-square w-full max-w-16 place-items-center rounded-card border border-line bg-white text-blue lg:size-15 lg:shrink-0 lg:rounded-control lg:border-0 lg:bg-tint', large && 'lg:hidden')}>
      <CategoryIcon name={name} className="size-8.5" />
    </span>
    <span className="min-w-0 max-w-full">
      <span className={cn('block text-xs leading-4 font-bold wrap-anywhere underline-offset-3 group-hover:underline', large ? 'lg:text-2xl lg:leading-7.5 lg:font-extrabold' : 'lg:text-[17px] lg:leading-5.75')}>{name}</span>
      <span className={cn('block max-lg:sr-only', !large && 'text-quiet')}>{count(inside, 'product')}</span>
    </span>
    {large && (
      <span aria-hidden="true" className="hidden grid-cols-5 items-end gap-2.5 lg:grid">
        {packs.map((product) => (
          <Image key={product.id} src={packPicture(product)} alt="" width={100} height={130} unoptimized className="h-32.5 w-full object-contain object-bottom" />
        ))}
      </span>
    )}
  </Link>
);
