import Link from 'next/link';
import { ReceiptText } from 'lucide-react';
import { getCategories } from '@/data/catalogue';
import { CartLink } from './cart-link';
import { CategoryNav } from './category-nav';
import { Logo } from './logo';
import { SearchBox } from './search-box';

/** The computer header. Phones have their own bars, which each page chooses. The search and the cart stay in sight. */
export async function SiteHeader() {
  return (
    <header className="hidden lg:contents">
      <div className="sticky top-0 z-30 bg-white">
        <div className="wrap flex items-center gap-8 py-3.5">
          <Logo />
          <SearchBox className="flex-1" />
          <Link href="/orders" className="flex min-h-11 items-center gap-2 font-bold whitespace-nowrap underline-offset-4 hover:underline">
            <ReceiptText aria-hidden="true" className="size-5.5" strokeWidth={1.7} />
            My orders
          </Link>
          <CartLink summary className="flex min-h-11 items-center gap-3 whitespace-nowrap" />
        </div>
      </div>
      <CategoryNav categories={await getCategories()} />
    </header>
  );
}
