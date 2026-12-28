import Link from 'next/link';
import { ChevronLeft, House, LayoutGrid, Phone, ReceiptText } from 'lucide-react';
import { settings } from '@/lib/settings';
import { cn } from '@/lib/utils';
import { CartLink } from './cart-link';
import { Logo } from './logo';
import { SearchBox } from './search-box';

export const PhoneShopHeader = () => (
  <header className="relative flex flex-col gap-2.5 bg-white px-4 pt-2.5 pb-3 shadow-[0_1px_0_var(--color-line)] lg:hidden">
    <div className="flex items-center justify-between gap-3">
      <Logo />
      {settings.phone && (
        <a href={`tel:${settings.phone}`} aria-label="Call the shop" className="-mr-2 grid size-11 place-items-center rounded-full">
          <Phone aria-hidden="true" className="size-5.5" />
        </a>
      )}
    </div>
    <SearchBox />
  </header>
);

/** The bar on pages that do one job, such as checkout: a way back and the page's name. */
export const PhoneTitleBar = ({ title, back, children }) => (
  <header className="sticky top-0 z-20 flex items-center gap-1 bg-white py-2 pr-4 pl-1.5 shadow-[0_1px_0_var(--color-line)] lg:hidden">
    <Link href={back.href} aria-label={back.label} className="grid size-11 place-items-center rounded-full">
      <ChevronLeft aria-hidden="true" className="size-6" />
    </Link>
    <p className="flex-1 text-[19px] leading-6 font-bold tracking-[-0.016em]">{title}</p>
    {children}
  </header>
);

const TABS = [
  { id: 'home', href: '/', label: 'Home', Icon: House },
  { id: 'products', href: '/products', label: 'Products', Icon: LayoutGrid },
  { id: 'orders', href: '/orders', label: 'My orders', Icon: ReceiptText },
];

const tab = (on) => cn('flex min-h-13 flex-col items-center justify-center gap-0.5 text-xs leading-4 font-medium text-quiet', on && 'font-bold text-navy');
const pill = (on) => cn('grid h-7.5 w-14 place-items-center rounded-full', on && 'bg-pressed');

export const BottomBar = ({ current }) => (
  <nav aria-label="Main" className="sticky bottom-0 z-30 mt-auto grid grid-cols-4 bg-white px-2 pt-1.75 pb-[max(0.5rem,env(safe-area-inset-bottom))] shadow-[0_-1px_0_var(--color-line)] lg:hidden">
    {TABS.map(({ id, href, label, Icon }) => (
      <Link key={id} href={href} aria-current={current === id ? 'page' : undefined} className={tab(current === id)}>
        <span className={pill(current === id)}>
          <Icon aria-hidden="true" className="size-5.75" />
        </span>
        {label}
      </Link>
    ))}
    <CartLink className={tab(false)} iconClass={pill(false)}>
      <span aria-hidden="true">Cart</span>
    </CartLink>
  </nav>
);
