import Link from 'next/link';
import { settings } from '@/lib/settings';
import { Logo } from './logo';

export const SiteFooter = () => (
  <footer className="mt-auto hidden bg-navy text-on-navy lg:block">
    <div className="wrap flex items-center justify-between gap-10 py-8">
      <Logo className="text-white" />
      <nav aria-label="Footer" className="flex gap-6.5 text-[15px] *:flex *:min-h-11 *:items-center *:hover:text-white">
        <Link href="/products">All products</Link>
        <Link href="/orders">My orders</Link>
        <Link href="/orders/find">Find an order</Link>
        {settings.phone && <a href={`tel:${settings.phone}`}>Call the shop</a>}
      </nav>
    </div>
  </footer>
);
