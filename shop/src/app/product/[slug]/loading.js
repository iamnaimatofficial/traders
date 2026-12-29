import { CartLink } from '@/components/layout/cart-link';
import { PhoneTitleBar } from '@/components/layout/phone-bars';
import { Skeleton } from '@/components/ui/skeleton';

/** The product page's outline, shown at once while a slow connection brings the rest. */
export default function LoadingProduct() {
  return (
    <>
      <PhoneTitleBar title="" back={{ href: '/products', label: 'Back to the products' }}>
        <CartLink className="grid size-11 place-items-center rounded-control" />
      </PhoneTitleBar>
      <main id="main" aria-busy="true" className="lg:wrap lg:grid lg:grid-cols-2 lg:items-start lg:gap-10 lg:pt-16.5 lg:pb-16">
        <Skeleton className="h-[calc(min(16.875rem,34svh)+2rem)] rounded-none lg:h-131 lg:rounded-card" />
        <div className="flex flex-col gap-4.5 px-4 py-5 lg:p-0">
          <Skeleton className="h-8 w-3/5 lg:h-10" />
          <Skeleton className="h-5 w-2/5" />
          <Skeleton className="h-19" />
          <Skeleton className="h-13.5" />
          <Skeleton className="h-40" />
          <p role="status" className="sr-only">
            Opening the product
          </p>
        </div>
      </main>
    </>
  );
}
