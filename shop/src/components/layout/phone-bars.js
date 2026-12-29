import Link from 'next/link';
import { ChevronLeft, House, LayoutGrid, ListPlus, Phone, ReceiptText } from 'lucide-react';
import { getShop } from '@/data/catalogue';
import { cn } from '@/lib/utils';
import { CartLink } from './cart-link';
import { Logo } from './logo';
import { SearchBox } from './search-box';

/** The name scrolls away and the search stays. */
export async function PhoneShopHeader() {
  const [phone] = (await getShop()).business.phones;
  return (
    <header className="sticky -top-13.5 z-30 flex flex-col gap-2 border-b border-line bg-white px-4 pt-2.5 pb-2.5 lg:hidden">
      <div className="flex h-11 items-center justify-between gap-3">
        <Logo />
        {phone && (
          <a href={phone.href} aria-label="Call the shop" className="-mr-2 grid size-11 place-items-center rounded-control">
            <Phone aria-hidden="true" className="size-5.5" />
          </a>
        )}
      </div>
      <SearchBox />
    </header>
  );
}

/** The bar on pages that do one job, such as checkout: a way back and the page's name. */
export const PhoneTitleBar = ({ title, back, children }) => (
  <header className="sticky top-0 z-20 flex min-h-12 items-center gap-1 border-b border-line bg-white pr-4 pl-1 lg:hidden">
    <Link href={back.href} aria-label={back.label} className="grid size-11 place-items-center rounded-control">
      <ChevronLeft aria-hidden="true" className="size-6" />
    </Link>
    <p className="flex-1 truncate text-[17px] leading-6 font-extrabold tracking-[-0.01em]">{title}</p>
    {children}
  </header>
);

const TABS = [
  { id: 'home', href: '/', label: 'Home', Icon: House },
  { id: 'products', href: '/products', label: 'Products', Icon: LayoutGrid },
  { id: 'quick', href: '/quick-order', label: 'Quick order', Icon: ListPlus },
  { id: 'orders', href: '/orders', label: 'Orders', Icon: ReceiptText },
];

const tab = (on) => cn('flex min-h-14 flex-col items-center justify-center gap-1 text-xs leading-4 whitespace-nowrap text-quiet', on && 'font-bold text-navy shadow-[inset_0_3px_0_var(--color-yellow)]');

export const BottomBar = ({ current }) => (
  <nav aria-label="Main" className="sticky bottom-0 z-30 mt-auto grid grid-cols-5 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
    {TABS.map(({ id, href, label, Icon }) => (
      <Link key={id} href={href} aria-current={current === id ? 'page' : undefined} className={tab(current === id)}>
        <Icon aria-hidden="true" className="size-5.5" strokeWidth={1.8} />
        {label}
      </Link>
    ))}
    <CartLink className={tab(false)}>Cart</CartLink>
  </nav>
);
