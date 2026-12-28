import Link from 'next/link';
import { ReceiptText } from 'lucide-react';
import { getCategories } from '@/data/catalogue';
import { buttonVariants } from '@/components/ui/button';
import { CartLink } from './cart-link';
import { CategoryNav } from './category-nav';
import { Logo } from './logo';
import { SearchBox } from './search-box';

/** The computer header. Phones have their own bars, which each page chooses. */
export async function SiteHeader() {
  const action = buttonVariants({ variant: 'ghost', className: 'px-3 text-[15px]' });
  return (
    <header className="relative hidden bg-white shadow-[0_1px_0_var(--color-line)] lg:block">
      <div className="wrap flex items-center gap-7 pt-3.5 pb-1.5">
        <Logo />
        <SearchBox className="flex-1" />
        <div className="flex gap-1.5">
          <Link href="/orders" className={action}>
            <ReceiptText aria-hidden="true" />
            My orders
          </Link>
          <CartLink showTotal className={action} />
        </div>
      </div>
      <CategoryNav categories={await getCategories()} />
    </header>
  );
}
