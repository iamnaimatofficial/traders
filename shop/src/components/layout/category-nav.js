'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ListPlus } from 'lucide-react';
import { cn } from '@/lib/utils';

const QUICK = '/quick-order';
const look = (on) => cn('flex min-h-11 shrink-0 items-center gap-2 underline-offset-4 hover:underline', on && 'font-bold shadow-[inset_0_-3px_0_var(--color-yellow)]');

const Links = ({ links, current }) => (
  <div className="hidden border-b border-line bg-white lg:block">
    <div className="wrap flex gap-7">
      <nav aria-label="Categories" className="no-bar flex min-w-0 flex-1 gap-x-7 overflow-x-auto">
        {links.map(({ href, name }) => (
          <Link key={href} href={href} aria-current={current === href ? 'page' : undefined} className={look(current === href)}>
            {name}
          </Link>
        ))}
      </nav>
      <Link href={QUICK} aria-current={current === QUICK ? 'page' : undefined} className={cn(look(current === QUICK), 'font-bold text-blue')}>
        <ListPlus aria-hidden="true" className="size-5" />
        Quick order
      </Link>
    </div>
  </div>
);

const Current = ({ links }) => <Links links={links} current={usePathname()} />;

export function CategoryNav({ categories }) {
  const links = [{ href: '/products', name: 'All products' }, ...categories.map(({ slug, name }) => ({ href: `/category/${slug}`, name }))];
  return (
    <Suspense fallback={<Links links={links} />}>
      <Current links={links} />
    </Suspense>
  );
}
