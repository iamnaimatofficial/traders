import { privateMetadata } from '@/lib/seo';
import { BottomBar } from '@/components/layout/phone-bars';
import { OrdersView } from '@/components/orders/orders-view';

export const metadata = privateMetadata('My orders');

export default function Orders() {
  return (
    <>
      <main id="main">
        <h1 className="title-page border-line bg-white px-4 py-3 max-lg:border-b lg:wrap lg:bg-transparent lg:pt-7 lg:pb-5">My orders</h1>
        <div className="wrap pt-4 pb-6 lg:pt-0 lg:pb-16">
          <OrdersView />
        </div>
      </main>
      <BottomBar current="orders" />
    </>
  );
}
