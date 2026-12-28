import Link from 'next/link';
import { settings } from '@/lib/settings';
import { cn } from '@/lib/utils';

const initials = settings.name.split(/\s+/).slice(0, 2).map((word) => word[0]).join('').toUpperCase();

export const Logo = ({ className }) => (
  <Link href="/" className={cn('flex min-h-11 items-center gap-2.5 text-[19px] font-extrabold tracking-[-0.02em] whitespace-nowrap lg:gap-3 lg:text-xl', className)}>
    <span aria-hidden="true" className="grid size-9 place-items-center rounded-[10px] bg-mint text-sm text-navy lg:size-9.5 lg:text-[15px]">
      {initials}
    </span>
    {settings.name}
  </Link>
);
