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
      <main id="main" className="wrap flex flex-1 flex-col pt-4 lg:pt-7 lg:pb-16">
        <h1 className="title-page pb-5 max-lg:sr-only">Your cart</h1>
        <CartView
          wide
          leave={
            <Link href="/products" className={buttonVariants({ variant: 'quiet', size: 'sm', className: '-ml-2 px-2' })}>
              Continue shopping
            </Link>
          }
        />
      </main>
    </>
  );
}
