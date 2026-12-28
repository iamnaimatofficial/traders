'use client';

import { Suspense } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cn } from '@/lib/utils';

const Links = ({ links, current }) => (
  <nav aria-label="Categories" className="wrap no-bar flex gap-x-6.5 overflow-x-auto">
    {links.map(({ href, name }) => (
      <Link
        key={href}
        href={href}
        aria-current={current === href ? 'page' : undefined}
        className={cn('flex min-h-11.5 shrink-0 items-center text-[15px] font-medium shadow-[inset_0_-3px_0_transparent] hover:shadow-[inset_0_-3px_0_var(--color-choice)]', current === href && 'font-bold shadow-[inset_0_-3px_0_var(--color-navy)]!')}
      >
        {name}
      </Link>
    ))}
  </nav>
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
