import { privateMetadata } from '@/lib/seo';
import { PhoneTitleBar } from '@/components/layout/phone-bars';
import { FindOrder } from '@/components/orders/find-order';

export const metadata = privateMetadata('Find an order');

export default function Find() {
  return (
    <>
      <PhoneTitleBar title="Find an order" back={{ href: '/orders', label: 'Back to my orders' }} />
      <main id="main" className="wrap pt-4 pb-6 lg:pt-7 lg:pb-16">
        <h1 className="pb-5 text-[28px] leading-8.5 font-bold tracking-[-0.022em] max-lg:sr-only">Find an order</h1>
        <FindOrder />
      </main>
    </>
  );
}
