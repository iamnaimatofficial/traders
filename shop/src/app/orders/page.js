import { privateMetadata } from '@/lib/seo';
import { BottomBar } from '@/components/layout/phone-bars';
import { OrdersView } from '@/components/orders/orders-view';

export const metadata = privateMetadata('My orders');

export default function Orders() {
  return (
    <>
      <main id="main">
        <h1 className="bg-white p-4 text-2xl leading-7.5 font-extrabold tracking-[-0.025em] shadow-[0_1px_0_var(--color-line)] lg:wrap lg:bg-transparent lg:pt-7 lg:pb-5 lg:text-[28px] lg:leading-8.5 lg:font-bold lg:shadow-none">My orders</h1>
        <div className="wrap pt-4 pb-6 lg:pt-0 lg:pb-16">
          <OrdersView />
        </div>
      </main>
      <BottomBar current="orders" />
    </>
  );
}
