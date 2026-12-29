import Link from 'next/link';
import { getShop } from '@/data/catalogue';
import { initialsOf } from '@/lib/business';
import { cn } from '@/lib/utils';
import { LogoPicture } from './logo-picture';

const Letters = ({ name, onDark }) => (
  <span aria-hidden="true" className={cn('grid size-8.5 shrink-0 content-center justify-items-stretch gap-0.75 rounded-sm px-1.75 text-center text-[15px] leading-4 tracking-normal text-white lg:size-9', onDark ? 'bg-blue' : 'bg-navy')}>
    {initialsOf(name)}
    <span className="h-0.75 bg-yellow" />
  </span>
);

/** The logo and the name of the business, as in Business details of the POS. */
export async function Logo({ className, onDark = false }) {
  const { name, logo } = (await getShop()).business;
  const letters = <Letters name={name} onDark={onDark} />;
  return (
    <Link href="/" className={cn('flex min-h-11 min-w-0 items-center gap-2.5 text-lg leading-5.5 font-extrabold tracking-[-0.02em] lg:max-w-80 lg:shrink-0 lg:text-xl lg:leading-6', onDark && 'text-white', className)}>
      {logo ? (
        <LogoPicture src={logo} onDark={onDark}>
          {letters}
        </LogoPicture>
      ) : (
        letters
      )}
      <span dir="auto" className="line-clamp-2 min-w-0 wrap-anywhere">
        {name}
      </span>
    </Link>
  );
}
