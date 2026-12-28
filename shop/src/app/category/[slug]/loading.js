import { BottomBar, PhoneShopHeader } from '@/components/layout/phone-bars';
import { Skeleton } from '@/components/ui/skeleton';

/** The list's outline, shown at once while a slow connection brings the products. */
export default function LoadingCategory() {
  return (
    <>
      <PhoneShopHeader />
      <main id="main" aria-busy="true" className="wrap flex flex-1 items-start gap-7 pt-4 pb-6 lg:pt-7 lg:pb-16">
        <Skeleton className="hidden h-100 w-55 shrink-0 lg:block" />
        <div className="flex-1">
          <Skeleton className="mb-4 h-11 w-56" />
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 lg:gap-4">
            {[1, 2, 3, 4].map((card) => (
              <Skeleton key={card} className="h-68 rounded-card lg:h-98" />
            ))}
          </div>
        </div>
        <p role="status" className="sr-only">
          Opening the products
        </p>
      </main>
      <BottomBar current="products" />
    </>
  );
}
