import Link from 'next/link';
import { privateMetadata } from '@/lib/seo';
import { buttonVariants } from '@/components/ui/button';
import { CartView } from '@/components/cart/cart-view';
import { PhoneTitleBar } from '@/components/layout/phone-bars';

export const metadata = privateMetadata('Your cart');

export default function Cart() {
  return (
    <>
      <PhoneTitleBar title="Your cart" back={{ href: '/products', label: 'Back to the products' }} />
      <main id="main" className="flex flex-1 flex-col bg-white px-4 lg:mx-auto lg:my-7 lg:mb-16 lg:w-full lg:max-w-170 lg:flex-none lg:overflow-clip lg:rounded-card lg:px-6 lg:pt-5 lg:inset-ring lg:inset-ring-line">
        <h1 className="text-[28px] leading-8.5 font-bold tracking-[-0.022em] max-lg:sr-only">Your cart</h1>
        <CartView
          leave={
            <Link href="/products" className={buttonVariants({ variant: 'quiet', className: 'mt-1 w-full' })}>
              Continue shopping
            </Link>
          }
        />
      </main>
    </>
  );
}
