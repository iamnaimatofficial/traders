import Link from 'next/link';
import { settings } from '@/lib/settings';
import { cn } from '@/lib/utils';

const initials = settings.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();

export const Logo = ({ className, onDark = false }) => (
  <Link href="/" className={cn('flex min-h-11 items-center gap-2.5 text-lg font-extrabold tracking-[-0.02em] whitespace-nowrap lg:text-xl', onDark && 'text-white', className)}>
    <span aria-hidden="true" className={cn('grid size-8.5 content-center justify-items-stretch gap-0.75 rounded-sm px-1.75 text-center text-[15px] leading-4 tracking-normal text-white lg:size-9', onDark ? 'bg-blue' : 'bg-navy')}>
      {initials}
      <span className="h-0.75 bg-yellow" />
    </span>
    {settings.name}
  </Link>
);
