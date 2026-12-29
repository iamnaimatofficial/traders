import { getCategories, getShop } from '@/data/catalogue';
import { pageMetadata } from '@/lib/seo';
import { CartLink } from '@/components/layout/cart-link';
import { PhoneTitleBar } from '@/components/layout/phone-bars';
import { QuickOrder } from '@/components/quick/quick-order';

export const generateMetadata = async () => pageMetadata(await getShop(), { title: 'Quick order', description: 'Order from one list: type how many cartons, bundles or packets you want, and add everything at once.', path: '/quick-order' });

export default async function QuickOrderPage() {
  return (
    <>
      <PhoneTitleBar title="Quick order" back={{ href: '/', label: 'Back to the shop' }}>
        <CartLink className="grid size-11 place-items-center rounded-control" />
      </PhoneTitleBar>
      <QuickOrder categories={await getCategories()} />
    </>
  );
}
