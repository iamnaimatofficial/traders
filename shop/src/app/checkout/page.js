import Link from 'next/link';
import { ChevronLeft } from 'lucide-react';
import { privateMetadata } from '@/lib/seo';
import { buttonVariants } from '@/components/ui/button';
import { CheckoutForm } from '@/components/checkout/checkout-form';
import { PhoneTitleBar } from '@/components/layout/phone-bars';

export const metadata = privateMetadata('Checkout');

export default function Checkout() {
  return (
    <>
      <PhoneTitleBar title="Checkout" back={{ href: '/cart', label: 'Back to your cart' }} />
      <main id="main" className="wrap flex flex-1 flex-col pt-4 lg:flex-none lg:pt-7 lg:pb-16">
        <Link href="/cart" className={buttonVariants({ variant: 'quiet', size: 'sm', className: '-ml-2 self-start px-2 max-lg:hidden' })}>
          <ChevronLeft aria-hidden="true" />
          Back to cart
        </Link>
        <h1 className="pb-5 text-[28px] leading-8.5 font-bold tracking-[-0.022em] max-lg:sr-only">Checkout</h1>
        <CheckoutForm />
      </main>
    </>
  );
}
