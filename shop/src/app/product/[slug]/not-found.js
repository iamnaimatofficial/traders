import Link from 'next/link';
import { SearchX } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { BottomBar, PhoneShopHeader } from '@/components/layout/phone-bars';
import { MessagePage } from '@/components/message-page';

export const metadata = { title: 'Product not found' };

export default function NotFound() {
  return (
    <>
      <PhoneShopHeader />
      <MessagePage
        Icon={SearchX}
        title="We could not find that product."
        action={
          <Link href="/products" className={buttonVariants()}>
            See all products
          </Link>
        }
      >
        It may no longer be sold here. Everything we have now is in the product list.
      </MessagePage>
      <BottomBar />
    </>
  );
}
