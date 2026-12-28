import { Suspense } from 'react';
import { privateMetadata } from '@/lib/seo';
import { PhoneTitleBar } from '@/components/layout/phone-bars';
import { OneOrder } from '@/components/orders/orders-view';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata = privateMetadata('Your order');

export default function Order({ params }) {
  return (
    <>
      <PhoneTitleBar title="Your order" back={{ href: '/orders', label: 'Back to my orders' }} />
      <main id="main">
        <h1 className="wrap pt-7 pb-5 text-[28px] leading-8.5 font-bold tracking-[-0.022em] max-lg:sr-only">My orders</h1>
        <div className="wrap pt-4 pb-6 lg:pt-0 lg:pb-16">
          <Suspense fallback={<Skeleton className="h-80" />}>
            <OneOrder params={params} />
          </Suspense>
        </div>
      </main>
    </>
  );
}
