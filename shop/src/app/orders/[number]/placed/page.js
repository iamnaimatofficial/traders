import { Suspense } from 'react';
import { privateMetadata } from '@/lib/seo';
import { OrderPlaced } from '@/components/orders/order-placed';
import { Skeleton } from '@/components/ui/skeleton';

export const metadata = privateMetadata('Order placed');

export default function Placed({ params }) {
  return (
    <main id="main" className="wrap pt-7 pb-26 lg:pt-12 lg:pb-18">
      <Suspense fallback={<Skeleton className="h-80" />}>
        <OrderPlaced params={params} />
      </Suspense>
    </main>
  );
}
